import { describe, expect, it } from "vitest";
import {
  classificarErro,
  classificarStatus,
  detalheErro,
  diasDesde,
  limparDetalhe,
} from "../../scripts/dados/contatos-regras";

describe("classificarStatus", () => {
  it("aceita sucesso e redirecionamento", () => {
    expect(classificarStatus(200)).toBe("ok");
    expect(classificarStatus(301)).toBe("ok");
  });
  it("reprova página inexistente e erro de servidor", () => {
    expect(classificarStatus(404)).toBe("quebrado");
    expect(classificarStatus(410)).toBe("quebrado");
    expect(classificarStatus(503)).toBe("quebrado");
  });
  it("trata bloqueio a robô como inconclusivo", () => {
    expect(classificarStatus(403)).toBe("inconclusivo");
    expect(classificarStatus(429)).toBe("inconclusivo");
  });
});

describe("classificarErro", () => {
  it("só DNS inexistente reprova", () => {
    expect(classificarErro({ cause: { code: "ENOTFOUND" } })).toBe("quebrado");
    expect(classificarErro({ cause: { code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" } })).toBe(
      "inconclusivo",
    );
    expect(classificarErro({ code: "ENOTFOUND" })).toBe("quebrado");
    expect(classificarErro({ code: "CERT_HAS_EXPIRED" })).toBe("inconclusivo");
    expect(classificarErro(new Error("x"))).toBe("inconclusivo");
  });
});

describe("detalheErro", () => {
  it("detalha código em texto e em cause", () => {
    expect(detalheErro({ code: "ENOTFOUND" })).toBe("ENOTFOUND");
    expect(detalheErro({ cause: { code: "CERT_HAS_EXPIRED" } })).toBe("CERT_HAS_EXPIRED");
    expect(detalheErro(new Error("x"))).toBe("Error: x");
  });
  it("não quebra com código numérico, como o TimeoutError do Bun", () => {
    expect(detalheErro({ code: 23 })).toBe("23");
    expect(detalheErro({ cause: { code: 6 } })).toBe("6");
    expect(classificarErro({ code: 23 })).toBe("inconclusivo");
  });
  it("sanitiza o detalhe e tolera erro vazio", () => {
    expect(detalheErro({ code: "a::b|c" })).toBe("a: :b c");
    expect(detalheErro(null)).toBe("");
    expect(detalheErro(undefined)).toBe("");
  });
});

describe("limparDetalhe", () => {
  it("neutraliza comando de workflow, quebra de tabela e texto não-string", () => {
    expect(limparDetalhe("a::b|c\nd")).toBe("a: :b c d");
    expect(limparDetalhe("a::::b")).toBe("a: :b");
    expect(limparDetalhe("a\x1b[31mb")).toBe("a [31mb");
    expect(limparDetalhe(23)).toBe("23");
    expect(limparDetalhe(null)).toBe("");
    expect(limparDetalhe("x".repeat(200))).toHaveLength(120);
  });
});

describe("diasDesde", () => {
  it("conta dias e trata data inválida como vencida", () => {
    expect(diasDesde("2026-11-03", new Date("2026-11-13T12:00:00Z"))).toBe(10);
    expect(diasDesde("lixo", new Date())).toBe(Number.POSITIVE_INFINITY);
  });
});
