import { describe, expect, it } from "vitest";
import {
  addMonths,
  discountedPrice,
  formatAddressLine,
  formatClientLine,
  formatDiscount,
  formatPhasePrice,
  normalizePhaseDiscount,
  parseLines,
  quoteFileName,
} from "./quoteDocument";

describe("sleva u fáze", () => {
  it("počítá cenu po slevě v procentech i v Kč", () => {
    expect(discountedPrice(55000, { typ: "procento", hodnota: 10 })).toBe(49500);
    expect(discountedPrice(55000, { typ: "castka", hodnota: 5000 })).toBe(50000);
    expect(discountedPrice(55000, { typ: null, hodnota: 10 })).toBe(55000);
  });

  it("procenta zaokrouhlí na celé koruny", () => {
    expect(discountedPrice(25555, { typ: "procento", hodnota: 15 })).toBe(21722);
  });

  it("nulová sleva znamená bez slevy", () => {
    expect(normalizePhaseDiscount(55000, "procento", 0)).toEqual({ ok: true, value: { typ: null, hodnota: 0 } });
    expect(normalizePhaseDiscount(55000, null, 10)).toEqual({ ok: true, value: { typ: null, hodnota: 0 } });
  });

  it("nedovolí víc než 100 %, zápornou slevu ani slevu vyšší než cena", () => {
    expect(normalizePhaseDiscount(55000, "procento", 120).ok).toBe(false);
    expect(normalizePhaseDiscount(55000, "castka", -5).ok).toBe(false);
    expect(normalizePhaseDiscount(55000, "castka", 60000).ok).toBe(false);
  });

  it("slevu v Kč zaokrouhlí na celé koruny", () => {
    expect(normalizePhaseDiscount(55000, "castka", 4999.6)).toEqual({ ok: true, value: { typ: "castka", hodnota: 5000 } });
  });

  it("formátuje slevu pro PDF", () => {
    expect(formatDiscount({ typ: "procento", hodnota: 10 })).toBe("sleva 10 %");
    expect(formatDiscount({ typ: "procento", hodnota: 12.5 })).toBe("sleva 12,5 %");
    expect(formatDiscount({ typ: "castka", hodnota: 5000 })).toBe("sleva 5 000 Kč");
    expect(formatDiscount({ typ: null, hodnota: 0 })).toBe("");
  });
});

describe("formatPhasePrice", () => {
  it("formátuje jako ve vzoru, s nezlomitelnou mezerou", () => {
    expect(formatPhasePrice(25000)).toBe("25 000,-");
    expect(formatPhasePrice(1250000)).toBe("1 250 000,-");
    expect(formatPhasePrice(900)).toBe("900,-");
  });

  it("nulu ukáže jako nevyplněnou cenu, ne jako zdarma", () => {
    expect(formatPhasePrice(0)).toBe("[cena]");
  });
});

describe("parseLines", () => {
  it("jeden řádek = jedna odrážka, prázdné řádky vynechá", () => {
    expect(parseLines("situace\r\n\n  řez \npohledy\n")).toEqual(["situace", "řez", "pohledy"]);
    expect(parseLines(null)).toEqual([]);
  });
});

describe("formatAddressLine / formatClientLine", () => {
  it("ulice s číslem, PSČ a obec", () => {
    expect(formatAddressLine({ street: "Pod zelenou cestou", houseNumber: "1759", zip: "511 01", city: "Turnov" })).toBe(
      "Pod zelenou cestou 1759, 511 01 Turnov",
    );
  });

  it("obec bez ulic dostane „č. p.“", () => {
    expect(formatClientLine("Martin Bušanovský", { houseNumber: "261", zip: "512 06", city: "Benešov u Semil" })).toBe(
      "Martin Bušanovský, č. p. 261, 512 06 Benešov u Semil",
    );
  });

  it("bez adresy jen jméno", () => {
    expect(formatClientLine("Eva Bušanská", {})).toBe("Eva Bušanská");
  });
});

describe("addMonths", () => {
  it("přičte měsíce", () => {
    expect(addMonths(3, new Date("2026-11-02T12:00:00Z"))).toBe("2027-02-02");
  });

  it("konec měsíce nepřeteče do dalšího", () => {
    expect(addMonths(3, new Date("2026-11-30T12:00:00Z"))).toBe("2027-02-28");
  });
});

describe("quoteFileName", () => {
  it("skládá kódy fází a příjmení zadavatele", () => {
    expect(quoteFileName(["PAS", "STU"], "Martin Bušanovský, č. p. 261, 512 06 Benešov", "CN-2026-001")).toBe(
      "Cenová nabídka_PAS+STU_Bušanovský",
    );
  });

  it("bez fází a zadavatele použije číslo", () => {
    expect(quoteFileName([], null, "CN-2026-001")).toBe("Cenová nabídka_CN-2026-001");
  });
});
