import { mkdir, writeFile } from "node:fs/promises";
import {
  adaptarProjeto,
  falhasExcedemLimite,
  paginarObrasGov,
  tentarExecucao,
  ultimaExecucao,
} from "./obras-api";
import { valorConfiavel, type Obra } from "./obras-regras";

const BASE = "https://api-publica.obrasgov.gestao.gov.br/obras";
const NORDESTE = ["MA", "PI", "CE", "RN", "PB", "PE", "AL", "SE", "BA"];
const POR_UF = Number(process.env["OBRAS_POR_UF"] ?? 30);
if (!Number.isInteger(POR_UF) || POR_UF < 1 || POR_UF > 100)
  throw new Error("OBRAS_POR_UF inválido");

const TAMANHO = 50;

const pausa = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

async function get<T>(url: string, tentativas = 4): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(90_000) });
      if (!r.ok) {
        if (r.status >= 400 && r.status < 500 && r.status !== 429) i = tentativas;
        throw new Error(`HTTP ${r.status}`);
      }
      return (await r.json()) as T;
    } catch (e) {
      if (i >= tentativas) throw new Error(`${url}: ${(e as Error).message}`);
      await pausa(2000 * i);
    }
  }
}

function consultar(
  recurso: string,
  filtros: Record<string, string>,
  pagina: number,
  tentativas?: number,
) {
  const params = new URLSearchParams({
    ...filtros,
    pagina: String(pagina),
    tamanho_da_pagina: String(TAMANHO),
  });
  return get<unknown>(`${BASE}/${recurso}?${params}`, tentativas);
}

async function execucaoFisica(id: string): Promise<number | null> {
  const itens = await paginarObrasGov(
    // Poucas tentativas: são dezenas de consultas dentro do timeout do job.
    (pagina) => consultar("execucao-fisica", { id_projeto_investimento: id }, pagina, 2),
    (i) =>
      i["id_projeto_investimento"] === id && typeof i["id_execucao_fisica"] === "number"
        ? i["id_execucao_fisica"]
        : null,
  );
  return ultimaExecucao(itens, id);
}

async function emLotes<T>(itens: T[], tamanho: number, fn: (x: T) => Promise<void>) {
  for (let i = 0; i < itens.length; i += tamanho)
    await Promise.all(itens.slice(i, i + tamanho).map(fn));
}

const obras: Obra[] = [];
const ufsComFalha: string[] = [];
let semExecucao = 0;
let falhasExecucao = 0;
for (const uf of NORDESTE) {
  try {
    const itens = await paginarObrasGov(
      (pagina) =>
        consultar("projeto-investimento", { uf_principal: uf, situacao: "Paralisada" }, pagina),
      (i) =>
        typeof i["id_projeto_investimento"] === "string" &&
        i["uf_principal"] === uf &&
        i["situacao"] === "Paralisada"
          ? i["id_projeto_investimento"]
          : null,
    );
    const filtradas = itens.map(adaptarProjeto).filter((o): o is Obra => o !== null);
    const base = filtradas
      .filter(valorConfiavel)
      .sort((a, b) => b.valorPrevisto - a.valorPrevisto)
      .slice(0, POR_UF);
    await emLotes(base, 5, async (o) => {
      o.execucaoFisica = await tentarExecucao(
        () => execucaoFisica(o.id),
        (motivo) => {
          falhasExecucao++;
          console.log(`::warning::${o.id} sem execução física: ${motivo}`);
        },
      );
      if (o.execucaoFisica === null) semExecucao++;
    });
    console.log(`${uf}: ${base.length} obras paralisadas`);
    obras.push(...base);
  } catch (e) {
    ufsComFalha.push(uf);
    console.log(`::warning::${uf} falhou: ${(e as Error).message}`);
  }
}

// Não substituir o snapshot anterior por uma coleta incompleta.
if (ufsComFalha.length > 0)
  throw new Error(`Falha em ${ufsComFalha.join(", ")}; abortando sem gravar`);

if (falhasExcedemLimite(falhasExecucao, obras.length))
  throw new Error(`${falhasExecucao} consultas de execução falharam; abortando sem gravar`);

// Sem nenhuma obra, a API provavelmente falhou; não sobrescrever o JSON público.
if (obras.length === 0) throw new Error("Nenhuma obra coletada; abortando sem gravar");
await mkdir("public/data", { recursive: true });
await writeFile(
  "public/data/obras.json",
  JSON.stringify(
    {
      aviso:
        "Dados do cadastro federal de obras (ObrasGov) como estavam na data da coleta. A situação pode ter mudado; confirme na fonte oficial antes de cobrar o órgão.",
      fonte: "ObrasGov (obrasgov.gestao.gov.br)",
      geradoEm: new Date().toISOString(),
      semExecucaoFisica: semExecucao,
      ufsComFalha,
      obras,
    },
    null,
    1,
  ) + "\n",
);
console.log(`${obras.length} obras gravadas`);
