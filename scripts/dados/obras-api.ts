import { normalizarObra } from "./obras-regras";

type Item = Record<string, unknown>;

function objeto(x: unknown): Item | null {
  return typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Item) : null;
}

export function adaptarProjeto(x: unknown) {
  const o = objeto(x);
  if (!o) return null;
  return normalizarObra(
    {
      idUnico: o["id_projeto_investimento"],
      nome: o["desc_nome"],
      uf: o["uf_principal"],
      situacao: o["situacao"],
      metaGlobal: o["desc_meta_global"],
      dataFinalPrevista: o["dt_final_prevista"],
      // dt_cadastro não é a data da mudança de situação.
      executores: Array.isArray(o["executores"])
        ? o["executores"].map((e) => ({ nome: objeto(e)?.["organizacao_executor"] }))
        : [],
      fontesDeRecurso: Array.isArray(o["investimentos_previstos"])
        ? o["investimentos_previstos"].map((f) => ({
            valorInvestimentoPrevisto: objeto(f)?.["vl_investimento_previsto"],
          }))
        : [],
    },
    null,
  );
}

export function ultimaExecucao(itens: Item[], id: string): number | null {
  const data = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/;
  const registros = itens
    .filter(
      (i) =>
        i["id_projeto_investimento"] === id &&
        typeof i["dt_atualizacao_execucao"] === "string" &&
        data.test(i["dt_atualizacao_execucao"]),
    )
    .sort((a, b) =>
      String(b["dt_atualizacao_execucao"]).localeCompare(String(a["dt_atualizacao_execucao"])),
    );
  const p = registros[0]?.["percentual_execucao_fisica"];
  // Sem desempate confiável, não escolher um percentual arbitrário.
  if (
    registros.some(
      (i) =>
        i["dt_atualizacao_execucao"] === registros[0]?.["dt_atualizacao_execucao"] &&
        i["percentual_execucao_fisica"] !== p,
    )
  )
    return null;
  return typeof p === "number" && Number.isFinite(p) && p >= 0 && p <= 100 ? p : null;
}

export async function tentarExecucao(
  consulta: () => Promise<number | null>,
  aoFalhar: (motivo: string) => void,
): Promise<number | null> {
  try {
    return await consulta();
  } catch (e) {
    aoFalhar((e as Error).message);
    return null;
  }
}

// Acima disso é a API que está instável, não uma ou outra obra.
export const falhasExcedemLimite = (falhas: number, consultas: number) =>
  falhas > Math.max(3, consultas * 0.1);

export async function paginarObrasGov(
  buscar: (pagina: number) => Promise<unknown>,
  chave: (item: Item) => string | number | null,
  maxPaginas = 20,
): Promise<Item[]> {
  const itens = new Map<string | number, Item>();
  let total: number | undefined;
  let paginas: number | undefined;
  for (let pagina = 1; pagina <= (paginas ?? 1); pagina++) {
    const r = objeto(await buscar(pagina));
    if (
      !r ||
      !Array.isArray(r["data"]) ||
      r["page_number"] !== pagina ||
      typeof r["total_pages"] !== "number" ||
      !Number.isInteger(r["total_pages"]) ||
      r["total_pages"] < 0 ||
      r["total_pages"] > maxPaginas ||
      typeof r["total_items"] !== "number" ||
      !Number.isInteger(r["total_items"]) ||
      r["total_items"] < 0
    )
      throw new Error(`Paginação inválida na página ${pagina}`);
    if (pagina === 1) {
      total = r["total_items"];
      paginas = r["total_pages"];
    } else if (total !== r["total_items"] || paginas !== r["total_pages"]) {
      throw new Error("O total do ObrasGov mudou durante a coleta");
    }
    if (r["data"].length === 0 && total !== 0)
      throw new Error("Página vazia antes do fim da coleta");
    for (const raw of r["data"]) {
      const item = objeto(raw);
      const id = item && chave(item);
      if (!item || id === null || itens.has(id)) throw new Error("Registro inválido ou duplicado");
      itens.set(id, item);
    }
  }
  if (itens.size !== total) throw new Error("Coleta incompleta no ObrasGov");
  return [...itens.values()];
}
