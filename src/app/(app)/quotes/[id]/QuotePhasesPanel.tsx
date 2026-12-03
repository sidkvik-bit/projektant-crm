"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  discountedPrice,
  formatDiscount,
  formatPhasePrice,
  hasDiscount,
  normalizePhaseDiscount,
  type PhaseDiscountType,
} from "@/lib/quoteDocument";
import type { QuotePhase } from "@/lib/quotePhases";

interface PhaseValues {
  nazev: string;
  odrazky: string;
  cena: number;
  slevaTyp: PhaseDiscountType | null;
  slevaHodnota: number;
}

interface PhaseTemplateOption {
  kod: string;
  nazev: string;
}

/**
 * Fáze nabídky (název, odrážky, cena, sleva) — jak je vidět v PDF. Přidávají se ze šablon
 * (Nastavení → Šablony fází) a pak se upravují jen tady; šablona zůstane beze změny.
 * Uložení jedné fáze při opuštění pole, ať se nic neztratí a PDF náhled je hned aktuální.
 */
export function QuotePhasesPanel({
  quoteId,
  phases,
  templates,
  onAddFromTemplates,
  onAddEmpty,
  onUpdate,
  onDelete,
  onMove,
}: {
  quoteId: string;
  phases: QuotePhase[];
  templates: PhaseTemplateOption[];
  onAddFromTemplates: (quoteId: string, codes: string[]) => Promise<void>;
  onAddEmpty: (quoteId: string) => Promise<void>;
  onUpdate: (quoteId: string, phaseId: string, values: PhaseValues) => Promise<void>;
  onDelete: (quoteId: string, phaseId: string) => Promise<void>;
  onMove: (quoteId: string, phaseId: string, direction: -1 | 1) => Promise<void>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Změnu se nepodařilo uložit.");
    } finally {
      setBusy(false);
    }
  }

  const total = phases.reduce((sum, p) => sum + p.cena_po_sleve, 0);
  const anyDiscount = phases.some((p) => hasDiscount({ typ: p.sleva_typ, hodnota: p.sleva_hodnota }));
  const used = new Set(phases.map((p) => p.kod).filter(Boolean));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">Přidat fázi:</span>
        {templates.map((t) => (
          <Button
            key={t.kod}
            variant={used.has(t.kod) ? "secondary" : "outline"}
            size="sm"
            title={t.nazev}
            disabled={busy}
            onClick={() => run(() => onAddFromTemplates(quoteId, [t.kod]))}
          >
            <Plus className="size-3.5" />
            {t.kod}
          </Button>
        ))}
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => run(() => onAddEmpty(quoteId))}>
          <Plus className="size-3.5" />
          Prázdná fáze
        </Button>
        {templates.length === 0 && (
          <a href="/settings/quote-phases" className="text-sm underline">
            Založit šablony fází
          </a>
        )}
      </div>

      {phases.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nabídka zatím nemá žádnou fázi.</p>
      ) : (
        phases.map((phase, i) => (
          <PhaseEditor
            key={`${phase.id}-${phase.nazev}-${phase.cena}-${phase.sleva_typ}-${phase.sleva_hodnota}-${phase.odrazky.join("|")}`}
            index={i}
            phase={phase}
            isFirst={i === 0}
            isLast={i === phases.length - 1}
            busy={busy}
            onSave={(values) => run(() => onUpdate(quoteId, phase.id, values))}
            onDelete={() => run(() => onDelete(quoteId, phase.id))}
            onMove={(direction) => run(() => onMove(quoteId, phase.id, direction))}
          />
        ))
      )}

      {phases.length > 0 && (
        <p className="text-right text-sm text-muted-foreground">
          Součet fází{anyDiscount ? " po slevách" : ""}: {formatPhasePrice(total)} (v PDF jen se zapnutým „Zobrazit součet“)
        </p>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

function PhaseEditor({
  index,
  phase,
  isFirst,
  isLast,
  busy,
  onSave,
  onDelete,
  onMove,
}: {
  index: number;
  phase: QuotePhase;
  isFirst: boolean;
  isLast: boolean;
  busy: boolean;
  onSave: (values: PhaseValues) => void;
  onDelete: () => void;
  onMove: (direction: -1 | 1) => void;
}) {
  const [nazev, setNazev] = useState(phase.nazev);
  const [odrazky, setOdrazky] = useState(phase.odrazky.join("\n"));
  const [cena, setCena] = useState(String(phase.cena));
  const [slevaTyp, setSlevaTyp] = useState<PhaseDiscountType>(phase.sleva_typ ?? "procento");
  const [sleva, setSleva] = useState(phase.sleva_hodnota ? String(phase.sleva_hodnota) : "");
  const [slevaError, setSlevaError] = useState<string | null>(null);

  const cenaNum = Number(cena) || 0;
  const slevaNum = Number(sleva) || 0;
  const savedTyp = phase.sleva_typ ?? "procento";
  const dirty =
    nazev !== phase.nazev ||
    odrazky !== phase.odrazky.join("\n") ||
    cenaNum !== phase.cena ||
    slevaNum !== phase.sleva_hodnota;

  // Uloží se při opuštění pole (nebo přepnutí % / Kč), ale jen s platnou slevou — neplatnou
  // ukáže u pole a nechá ji opravit, ať se neuloží nic s nesmyslnou slevou.
  function save(typ: PhaseDiscountType = slevaTyp) {
    const checked = normalizePhaseDiscount(cenaNum, typ, slevaNum);
    if (!checked.ok) {
      setSlevaError(checked.error);
      return;
    }
    setSlevaError(null);
    const changedTyp = slevaNum > 0 && typ !== savedTyp;
    if (!dirty && !changedTyp) return;
    onSave({ nazev, odrazky, cena: cenaNum, slevaTyp: checked.value.typ, slevaHodnota: checked.value.hodnota });
  }

  const preview = normalizePhaseDiscount(cenaNum, slevaTyp, slevaNum);
  const discount = preview.ok ? preview.value : null;

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium">{index + 1}/</span>
        {phase.kod && <Badge variant="outline">{phase.kod}</Badge>}
        <Input aria-label="Název fáze" value={nazev} onChange={(e) => setNazev(e.target.value)} onBlur={() => save()} />
        <div className="flex shrink-0 gap-1">
          <Button variant="ghost" size="icon-sm" title="Posunout nahoru" disabled={busy || isFirst} onClick={() => onMove(-1)}>
            <ArrowUp className="size-4" />
          </Button>
          <Button variant="ghost" size="icon-sm" title="Posunout dolů" disabled={busy || isLast} onClick={() => onMove(1)}>
            <ArrowDown className="size-4" />
          </Button>
          <Button variant="ghost" size="icon-sm" title="Odebrat fázi" disabled={busy} onClick={onDelete}>
            <Trash2 className="size-4" />
          </Button>
        </div>
      </div>
      <div className="space-y-1">
        <Label className="text-xs text-muted-foreground">Odrážky (jeden řádek = jedna odrážka)</Label>
        <Textarea rows={Math.max(3, phase.odrazky.length + 1)} value={odrazky} onChange={(e) => setOdrazky(e.target.value)} onBlur={() => save()} />
      </div>
      <div className="flex items-center justify-end gap-2">
        <Label className="text-xs text-muted-foreground">Cena (Kč)</Label>
        <Input
          aria-label="Cena fáze"
          className="w-36 text-right"
          type="number"
          step={500}
          min={0}
          value={cena}
          onChange={(e) => setCena(e.target.value)}
          onBlur={() => save()}
        />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Label className="text-xs text-muted-foreground">Sleva</Label>
        <Input
          aria-label="Sleva fáze"
          className="w-28 text-right"
          type="number"
          step={slevaTyp === "procento" ? 1 : 500}
          min={0}
          max={slevaTyp === "procento" ? 100 : undefined}
          placeholder="0"
          value={sleva}
          onChange={(e) => setSleva(e.target.value)}
          onBlur={() => save()}
        />
        <div className="flex gap-1" role="group" aria-label="Typ slevy">
          {(["procento", "castka"] as const).map((typ) => (
            <Button
              key={typ}
              type="button"
              size="sm"
              variant={slevaTyp === typ ? "secondary" : "ghost"}
              aria-pressed={slevaTyp === typ}
              disabled={busy}
              // Bez toho by kliknutí nejdřív opustilo pole slevy (uložení se starým typem)
              // a tlačítko by se během ukládání zakázalo dřív, než klik doběhne.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setSlevaTyp(typ);
                save(typ);
              }}
            >
              {typ === "procento" ? "%" : "Kč"}
            </Button>
          ))}
        </div>
      </div>
      {slevaError ? (
        <p className="text-right text-sm text-destructive">{slevaError}</p>
      ) : discount && hasDiscount(discount) ? (
        <p className="text-right text-sm text-muted-foreground">
          {formatPhasePrice(cenaNum)} → {formatDiscount(discount)} →{" "}
          <strong>{formatPhasePrice(discountedPrice(cenaNum, discount))}</strong>
        </p>
      ) : null}
    </div>
  );
}
