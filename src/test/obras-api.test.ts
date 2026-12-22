import { describe, expect, it, vi } from "vitest";
import {
  adaptarProjeto,
  falhasExcedemLimite,
  paginarObrasGov,
  tentarExecucao,
  ultimaExecucao,
} from "../../scripts/dados/obras-api";

const arari = {
  id_projeto_investimento: "66835.21-10",
  desc_nome: "Escola em Arari/MA",
  uf_principal: "MA",
  situacao: "Paralisada",
  desc_meta_global: "Escola 12 Salas",
  dt_final_prevista: "2017-12-31",
  dt_cadastro: "2025-07-23",
  executores: [{ organizacao_executor: "FUNDO NACIONAL DE DESENVOLVIMENTO DA EDUCAÇÃO" }],
  investimentos_previstos: [{ vl_investimento_previsto: 36_234_000 }],
};
const etapa = (page_number: number, ids: number[], total_items = 2, total_pages = 2) => ({
  data: ids.map((id) => ({ id })),
  page_number,
  total_items,
  total_pages,
});
const id = (item: Record<string, unknown>) => (typeof item["id"] === "number" ? item["id"] : null);

describe("nova API ObrasGov", () => {
  it("mantém o contrato do site sem confundir cadastro e situação", () => {
    expect(adaptarProjeto(arari)).toMatchObject({
      id: "66835.21-10",
      uf: "MA",
      executor: "FUNDO NACIONAL DE DESENVOLVIMENTO DA EDUCAÇÃO",
      valorPrevisto: 36_234_000,
      execucaoFisica: null,
      dataFinalPrevista: "2017-12-31",
      dataSituacao: null,
    });
  });

  it("mantém o filtro de dados pessoais e tolera elementos inválidos", () => {
    expect(adaptarProjeto({ ...arari, desc_nome: "Pessoa 123.456.789-01" })).toBeNull();
    expect(
      adaptarProjeto({
        ...arari,
        executores: [{ organizacao_executor: "Pessoa 12345678901" }],
        investimentos_previstos: [null, { vl_investimento_previsto: 10_000 }],
      }),
    ).toMatchObject({ executor: "Não informado", valorPrevisto: 10_000 });
  });

  it("não publica CPF vindo da meta global", () => {
    expect(
      adaptarProjeto({ ...arari, desc_meta_global: "Casa de Pessoa 123.456.789-01" }),
    ).toMatchObject({ tipo: "Obra" });
  });

  it("seleciona a execução mais recente do projeto, sem preencher ausências", () => {
    const item = {
      id_projeto_investimento: arari.id_projeto_investimento,
      dt_atualizacao_execucao: "2026-05-15",
      percentual_execucao_fisica: 1.79,
    };
    expect(
      ultimaExecucao(
        [
          { ...item, dt_atualizacao_execucao: "2025-03-02", percentual_execucao_fisica: 1 },
          { ...item, id_projeto_investimento: "outra", dt_atualizacao_execucao: "2026-06-01" },
          item,
        ],
        arari.id_projeto_investimento,
      ),
    ).toBe(1.79);
    expect(
      ultimaExecucao([{ ...item, percentual_execucao_fisica: 110 }], arari.id_projeto_investimento),
    ).toBeNull();
    expect(ultimaExecucao([], arari.id_projeto_investimento)).toBeNull();
  });

  it("não escolhe percentual quando há empate na data mais recente", () => {
    const item = {
      id_projeto_investimento: arari.id_projeto_investimento,
      dt_atualizacao_execucao: "2026-05-15",
      percentual_execucao_fisica: 10,
    };
    expect(
      ultimaExecucao(
        [item, { ...item, percentual_execucao_fisica: 20 }],
        arari.id_projeto_investimento,
      ),
    ).toBeNull();
  });

  it("aceita data de atualização com fuso", () => {
    for (const fuso of ["Z", "-03:00"])
      expect(
        ultimaExecucao(
          [
            {
              id_projeto_investimento: arari.id_projeto_investimento,
              dt_atualizacao_execucao: `2026-05-15T10:00:00${fuso}`,
              percentual_execucao_fisica: 5,
            },
          ],
          arari.id_projeto_investimento,
        ),
      ).toBe(5);
  });

  it("falha na execução de uma obra vira ausência e é avisada", async () => {
    const aoFalhar = vi.fn();
    expect(await tentarExecucao(async () => 42, aoFalhar)).toBe(42);
    expect(aoFalhar).not.toHaveBeenCalled();
    expect(
      await tentarExecucao(async () => {
        throw new Error("HTTP 500");
      }, aoFalhar),
    ).toBeNull();
    expect(aoFalhar).toHaveBeenCalledWith("HTTP 500");
  });

  it("aborta só quando as falhas de execução passam do limite", () => {
    expect(falhasExcedemLimite(3, 10)).toBe(false);
    expect(falhasExcedemLimite(4, 10)).toBe(true);
    expect(falhasExcedemLimite(7, 73)).toBe(false);
    expect(falhasExcedemLimite(8, 73)).toBe(true);
  });

  it("faz paginação a partir de 1 e aceita consulta realmente vazia", async () => {
    const buscar = vi.fn(async (p: number) => etapa(p, [p]));
    expect(await paginarObrasGov(buscar, id)).toEqual([{ id: 1 }, { id: 2 }]);
    expect(buscar.mock.calls).toEqual([[1], [2]]);
    expect(await paginarObrasGov(async () => etapa(1, [], 0, 0), id)).toEqual([]);
  });

  it("rejeita páginas repetidas, contagem instável, respostas antigas e coleta incompleta", async () => {
    await expect(paginarObrasGov(async (p) => etapa(p, [1]), id)).rejects.toThrow("duplicado");
    await expect(paginarObrasGov(async (p) => etapa(p, [p], p + 1), id)).rejects.toThrow("mudou");
    await expect(paginarObrasGov(async () => ({ content: [] }), id)).rejects.toThrow("inválida");
    await expect(paginarObrasGov(async () => etapa(1, [1], 2, 1), id)).rejects.toThrow(
      "incompleta",
    );
    await expect(paginarObrasGov(async () => etapa(1, [1]), id, 1)).rejects.toThrow("inválida");
  });
});
