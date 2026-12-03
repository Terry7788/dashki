'use client';

// The New food / Edit food sheet. Used by the Foods page and by the Journal's Edit entry.

import { useState, useEffect, useRef } from 'react';
import {
  Sparkles,
  Loader2,
  Camera,
  Check,
} from 'lucide-react';
import { createFood, updateFood, estimateFood, scanFoodLabel } from '@/lib/api';
import type { Food, MealType } from '@/lib/types';
import { useIsNarrow } from '@/lib/useIsNarrow';
import { kcalToKjStr, kjToKcalStr } from '@/lib/energy';
import { FoodSheet, Seg, NumBox, Toggle, Stepper, useIsWide } from '@/components/food/FoodSheet';

// ─── Types ────────────────────────────────────────────────────────────────────

type BaseUnit = 'grams' | 'ml' | 'servings';

interface FoodFormData {
  name: string;
  base_amount: string;
  base_unit: BaseUnit;
  /** Calories per (base_amount × base_unit) — NOT necessarily per 100g.
   *  Field name is legacy; the value semantics follow the current unit/amount. */
  calories_per_100g: string;
  protein_per_100g: string;
  carbs_per_100g: string;
  fat_per_100g: string;
  fiber_per_100g: string;
  serving_size_g: string;
}

/** Human-readable label for "per (amount × unit)" — used in field captions
 *  so users know what the value they're typing represents. */
function formatBaseLabel(unit: BaseUnit, amount: string | number): string {
  const n = typeof amount === 'string' ? parseFloat(amount) || 0 : amount;
  if (unit === 'servings') return n === 1 ? '1 serving' : `${n} servings`;
  if (unit === 'ml') return `${n}ml`;
  return `${n}g`;
}


// New foods default to "per 1 serving" — most users add a packaged item
// and just want to type/scan the per-serve values straight from the
// label without doing per-100g math. Edits still load whatever base the
// food was originally saved with.
const defaultForm = (): FoodFormData => ({
  name: '',
  base_amount: '1',
  base_unit: 'servings',
  calories_per_100g: '',
  protein_per_100g: '',
  carbs_per_100g: '',
  fat_per_100g: '',
  fiber_per_100g: '',
  serving_size_g: '',
});

const MEAL_TYPES: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];
const MEAL_LABELS: Record<MealType, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
};

// ─── Validation ───────────────────────────────────────────────────────────────

interface FormErrors {
  name?: string;
  calories_per_100g?: string;
}

function validate(form: FoodFormData): FormErrors {
  const errors: FormErrors = {};
  if (!form.name.trim()) errors.name = 'Name is required';
  if (!form.calories_per_100g || isNaN(Number(form.calories_per_100g)) || Number(form.calories_per_100g) < 0) {
    errors.calories_per_100g = 'Valid calories required';
  }
  return errors;
}

// ─── Label-scan helpers ───────────────────────────────────────────────────────

// Resize a captured image to keep the upload payload small (and the vision
// API call fast/cheap) without losing label legibility. Max edge 1280px,
// JPEG q=0.82 typically lands ~150-500KB even for big phone cameras.
const SCAN_MAX_EDGE = 1280;
const SCAN_JPEG_QUALITY = 0.82;

async function fileToResizedJpegDataUrl(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(new Error('Could not read the selected file'));
    fr.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not decode the image'));
    el.src = dataUrl;
  });

  const { naturalWidth: w, naturalHeight: h } = img;
  const scale = Math.min(1, SCAN_MAX_EDGE / Math.max(w, h));
  const dw = Math.max(1, Math.round(w * scale));
  const dh = Math.max(1, Math.round(h * scale));

  const canvas = document.createElement('canvas');
  canvas.width = dw;
  canvas.height = dh;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas not supported');
  ctx.drawImage(img, 0, 0, dw, dh);
  return canvas.toDataURL('image/jpeg', SCAN_JPEG_QUALITY);
}

// ─── Food Form Modal ──────────────────────────────────────────────────────────

export interface FoodModalProps {
  isOpen: boolean;
  onClose: () => void;
  editingFood: Food | null;
  onSaved: (food: Food, isEdit: boolean) => void;
  onAddToJournal?: (food: Food, mealType: MealType, servings: number) => void;
}

export function FoodModal({ isOpen, onClose, editingFood, onSaved, onAddToJournal }: FoodModalProps) {
  const [form, setForm] = useState<FoodFormData>(defaultForm());
  const [errors, setErrors] = useState<FormErrors>({});
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState('');
  const [addToJournal, setAddToJournal] = useState(false);
  const [journalMealType, setJournalMealType] = useState<MealType>('breakfast');
  const [journalServings, setJournalServings] = useState('1');
  // AI estimate state — only meaningful when creating a new food (not editing)
  const [aiEstimating, setAiEstimating] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiResult, setAiResult] = useState<{ portion: string; reasoning: string } | null>(null);
  // Label-scan state — same lifecycle as AI estimate, separate UI panel.
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [scanResult, setScanResult] = useState<{
    confidence: 'high' | 'medium' | 'low';
    reasoning: string;
  } | null>(null);
  const scanInputRef = useRef<HTMLInputElement | null>(null);
  // kJ field state — DB stores kcal only. kjDraft holds the literal string
  // the user typed into the kJ input so that round-trip rounding doesn't
  // overwrite their keystrokes mid-edit. kjFromUser flips on when the kJ
  // field becomes the source of truth; any edit to the kcal field flips it
  // back off so kJ re-derives from kcal.
  const [kjDraft, setKjDraft] = useState('');
  const [kjFromUser, setKjFromUser] = useState(false);
  // AI guess needs a name: a hint shows when it's pressed without one.
  const [aiNameHint, setAiNameHint] = useState(false);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const wide = useIsWide();
  // Unfolded Fold (~874 px) and up: wide numbers pane with 4 macro columns.
  const sideWide = !useIsNarrow(820);
  const macroCols4 = wide ? sideWide : false;

  useEffect(() => {
    if (editingFood) {
      // Load the food's ACTUAL base — not always 'grams'/'100'. mapFood's
      // calories_per_100g alias is misnamed for non-grams foods (it returns
      // the raw per-base value when unit isn't grams), so prefer the raw
      // `calories`/`protein`/etc fields which always represent
      // "per (base_amount × base_unit)". Cast through `unknown` because
      // the Food type doesn't declare `carbs`/`fat` directly even though
      // the API returns them, and the canonical Unit doesn't include the
      // legacy DB string 'grams' which we still defensively handle.
      const f = editingFood as Food & {
        carbs?: number; fat?: number; fiber?: number;
        baseUnit?: string; base_unit?: string;
      };
      const rawBaseUnit = (f.baseUnit ?? f.base_unit ?? 'g') as string;
      const dbUnit: BaseUnit =
        rawBaseUnit === 'g' || rawBaseUnit === 'grams' ? 'grams'
        : rawBaseUnit === 'ml' ? 'ml'
        : 'servings';
      const baseAmount = f.baseAmount ?? f.base_amount ?? 100;
      setForm({
        name: f.name,
        base_amount: String(baseAmount),
        base_unit: dbUnit,
        calories_per_100g: String(f.calories ?? f.calories_per_100g ?? ''),
        protein_per_100g: String(f.protein ?? f.protein_per_100g ?? ''),
        carbs_per_100g: String(f.carbs ?? f.carbs_per_100g ?? ''),
        fat_per_100g: String(f.fat ?? f.fat_per_100g ?? ''),
        fiber_per_100g: String(f.fiber ?? f.fiber_per_100g ?? ''),
        serving_size_g: f.serving_size_g != null ? String(f.serving_size_g) : '',
      });
    } else {
      setForm(defaultForm());
    }
    setErrors({});
    setServerError('');
    setAddToJournal(false);
    setJournalMealType('breakfast');
    setJournalServings('1');
    setAiResult(null);
    setAiError('');
    setAiEstimating(false);
    setScanResult(null);
    setScanError('');
    setScanning(false);
    setKjDraft('');
    setKjFromUser(false);
    setAiNameHint(false);
  }, [editingFood, isOpen]);

  function set(field: keyof FoodFormData, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (errors[field as keyof FormErrors]) {
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    }
  }

  async function handleScanFile(file: File) {
    if (scanning) return;
    setScanning(true);
    setScanError('');
    setScanResult(null);
    try {
      const dataUrl = await fileToResizedJpegDataUrl(file);
      const r = await scanFoodLabel(dataUrl);
      // Scan results are always per 1 serving. Lock the base to that so
      // the field labels say "per 1 serving" and the values map 1:1.
      // Name is intentionally NOT prefilled — labels rarely give a clean
      // product name and the user always wants to write their own.
      setForm((prev) => ({
        ...prev,
        base_amount: '1',
        base_unit: 'servings',
        calories_per_100g: String(r.calories),
        protein_per_100g: String(r.protein),
        carbs_per_100g: String(r.carbs),
        fat_per_100g: String(r.fat),
        fiber_per_100g: String(r.fiber),
        serving_size_g: r.servingSize != null ? String(r.servingSize) : prev.serving_size_g,
      }));
      // Energy: if the label only printed kJ (typical AU/EU label),
      // treat the printed kJ as source-of-truth so the saved value
      // matches the label exactly. The kcal field then derives from it.
      // Otherwise (label printed kcal/Cal, or both), kcal is the truth
      // and kJ derives.
      if (r.energyPrintedAs === 'kj' && r.kj != null) {
        setKjDraft(String(r.kj));
        setKjFromUser(true);
      } else {
        setKjDraft('');
        setKjFromUser(false);
      }
      setAiResult(null);    // a fresh scan supersedes any prior AI estimate panel
      setScanResult({ confidence: r.confidence, reasoning: r.reasoning });
    } catch (e: unknown) {
      setScanError(e instanceof Error ? e.message : 'Could not scan that label');
    } finally {
      setScanning(false);
    }
  }

  async function handleAiGuess() {
    if (!form.name.trim() || aiEstimating) return;
    setAiEstimating(true);
    setAiError('');
    try {
      const r = await estimateFood(form.name.trim());
      // AI returns totals for an assumed serving — force the form to
      // "per 1 serving" so the numbers map 1:1 without conversion.
      setForm((prev) => ({
        ...prev,
        base_unit: 'servings',
        base_amount: '1',
        calories_per_100g: String(r.calories),
        protein_per_100g: String(r.protein),
        carbs_per_100g: String(r.carbs),
        fat_per_100g: String(r.fat),
        fiber_per_100g: String(r.fiber),
        serving_size_g: r.servingSize != null ? String(r.servingSize) : prev.serving_size_g,
      }));
      setKjFromUser(false); // kJ re-derives from the AI-filled kcal
      setAiResult({ portion: r.portion, reasoning: r.reasoning });
    } catch (e: unknown) {
      setAiError(e instanceof Error ? e.message : 'Could not estimate this food');
    } finally {
      setAiEstimating(false);
    }
  }

  async function handleSubmit(addToJournalAfterSave: boolean = false) {
    const errs = validate(form);
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSaving(true);
    setServerError('');
    // Send base_amount/baseUnit on every save so unit toggles in the form
    // actually persist. Earlier the payload dropped these silently — the
    // food's stored base_unit never changed even when the user switched
    // it in the modal. Backend accepts either camelCase or snake_case
    // and normalises legacy 'grams'/'servings' on read via mapFood, so
    // sending the form's BaseUnit values is fine on the wire even though
    // the canonical Unit type is narrower.
    const payload = {
      name: form.name.trim(),
      baseAmount: Number(form.base_amount) || 100,
      baseUnit: form.base_unit,
      calories_per_100g: Number(form.calories_per_100g),
      protein_per_100g: Number(form.protein_per_100g) || 0,
      carbs_per_100g: Number(form.carbs_per_100g) || 0,
      fat_per_100g: Number(form.fat_per_100g) || 0,
      fiber_per_100g: Number(form.fiber_per_100g) || 0,
      serving_size_g: form.serving_size_g ? Number(form.serving_size_g) : undefined,
    } as unknown as Omit<Food, 'id' | 'created_at'>;

    try {
      let food: Food;
      if (editingFood) {
        food = await updateFood(editingFood.id, payload);
        onSaved(food, true);
      } else {
        food = await createFood(payload);
        onSaved(food, false);
      }

      if (addToJournalAfterSave && onAddToJournal) {
        onAddToJournal(food, journalMealType, parseFloat(journalServings) || 1);
      }

      onClose();
    } catch (e: unknown) {
      setServerError(e instanceof Error ? e.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  }

  // ─── Presentation (Fold 8 design, 2026-11-12) ──────────────────────────────
  const isNew = !editingFood;
  const canLog = isNew && !!onAddToJournal;
  const perLabel = formatBaseLabel(form.base_unit, form.base_amount);
  const kjValue = kjFromUser ? kjDraft : kcalToKjStr(form.calories_per_100g);
  const unitShort = form.base_unit === 'grams' ? 'g' : form.base_unit === 'ml' ? 'ml'
    : (parseFloat(form.base_amount) || 0) === 1 ? 'serving' : 'servings';
  const servingsNum = parseFloat(journalServings) || 0;

  function changeUnit(newUnit: BaseUnit) {
    if (newUnit === form.base_unit) return;
    // Same rule as before: sensible default amount for the new unit, nutrient
    // values left alone (the per-label makes clear what they mean).
    if (newUnit === 'servings') set('base_amount', '1');
    else if (newUnit === 'grams' || newUnit === 'ml') set('base_amount', '100');
    set('base_unit', newUnit);
  }

  function setCalories(v: string) {
    set('calories_per_100g', v);
    setKjFromUser(false); // kJ re-derives from kcal
  }

  function setKj(v: string) {
    setKjDraft(v);
    setKjFromUser(true);
    set('calories_per_100g', kjToKcalStr(v));
  }

  function aiClick() {
    if (!form.name.trim()) {
      // AI needs a name to guess from — point at the name box instead.
      setAiNameHint(true);
      nameInputRef.current?.focus();
      return;
    }
    setAiNameHint(false);
    handleAiGuess();
  }

  // Per 100 g / ml, from the entered numbers when the weight is known.
  const kcalNum = parseFloat(form.calories_per_100g);
  const protNum = parseFloat(form.protein_per_100g);
  const carbNum = parseFloat(form.carbs_per_100g);
  const fatNum = parseFloat(form.fat_per_100g);
  const amountNum = parseFloat(form.base_amount) || 0;
  const servingG = parseFloat(form.serving_size_g) || 0;
  const weightOfBase = form.base_unit === 'servings' ? amountNum * servingG : amountNum;
  const per100Unit = form.base_unit === 'ml' ? 'ml' : 'g';
  const per100 = weightOfBase > 0 && Number.isFinite(kcalNum)
    ? { kcal: (kcalNum * 100) / weightOfBase, protein: Number.isFinite(protNum) ? (protNum * 100) / weightOfBase : null }
    : null;
  const protPer100kcal = Number.isFinite(kcalNum) && kcalNum > 0 && Number.isFinite(protNum)
    ? (protNum * 100) / kcalNum : null;
  const ppkRating = protPer100kcal == null ? null
    : protPer100kcal >= 10 ? { text: 'great', color: 'var(--color-success)' }
    : protPer100kcal >= 6 ? { text: 'good', color: 'var(--color-success)' }
    : protPer100kcal >= 3 ? { text: 'ok', color: 'var(--color-muted-foreground)' }
    : { text: 'low', color: 'var(--color-warning)' };
  const pCal = (Number.isFinite(protNum) ? protNum : 0) * 4;
  const cCal = (Number.isFinite(carbNum) ? carbNum : 0) * 4;
  const fCal = (Number.isFinite(fatNum) ? fatNum : 0) * 9;
  const macroCal = pCal + cCal + fCal;
  const split = macroCal > 0
    ? { p: Math.round((pCal / macroCal) * 100), c: Math.round((cCal / macroCal) * 100), f: Math.round((fCal / macroCal) * 100) }
    : null;

  const fmt1 = (n: number) => String(Math.round(n * 10) / 10);
  const errText: React.CSSProperties = { fontSize: 12, color: 'var(--color-critical)', marginTop: -2, paddingLeft: 2 };
  const iconSm: React.CSSProperties = { width: 16, height: 16 };

  const scanInput = isNew ? (
    /* Hidden file input — `capture="environment"` makes mobile browsers open
       the rear camera directly; on desktop it falls back to a file picker.
       NOTE on iOS: do NOT use `display: none` here (with the body scroll lock
       active, iOS suspends pointer events on the sheet after the camera closes
       if the input was display:none). Visually hidden instead, and the value
       reset is deferred out of the onChange tick for the same reason. */
    <input
      ref={scanInputRef}
      type="file"
      accept="image/*"
      capture="environment"
      tabIndex={-1}
      aria-hidden="true"
      style={{
        position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden',
        clip: 'rect(0,0,0,0)', whiteSpace: 'nowrap', border: 0, opacity: 0, pointerEvents: 'none',
      }}
      onChange={(e) => {
        const target = e.target;
        const f = target.files?.[0];
        if (f) handleScanFile(f);
        setTimeout(() => {
          target.value = '';
          target.blur();
        }, 0);
      }}
    />
  ) : null;

  const openScan = () => scanInputRef.current?.click();

  const scanBtnInner = scanning ? (
    <><Loader2 className="animate-spin" style={iconSm} /> Reading the label…</>
  ) : (
    <><Camera style={iconSm} /> Scan label</>
  );
  const aiBtnInner = (label: string) => aiEstimating ? (
    <><Loader2 className="animate-spin" style={iconSm} /> AI is guessing…</>
  ) : (
    <><Sparkles style={iconSm} /> {label}</>
  );

  const scanCard = scanResult && !scanError ? (
    <div className="fs-card" style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 4,
      borderColor: 'color-mix(in srgb, var(--color-primary) 40%, transparent)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 14, fontWeight: 600, color: 'var(--color-primary)' }}>
        <Check style={iconSm} /> Label scanned
        <span className="fs-meta" style={{ fontWeight: 500, marginLeft: 'auto' }}>{scanResult.confidence} confidence</span>
      </div>
      <div style={{ fontSize: 13, lineHeight: 1.45 }}>{scanResult.reasoning}</div>
      <div className="fs-meta" style={{ whiteSpace: 'normal' }}>Check every number before saving — label reading isn&rsquo;t perfect.</div>
      <button type="button" onClick={openScan} disabled={scanning}
        style={{ alignSelf: 'flex-start', border: 0, background: 'transparent', padding: '2px 0', font: 'inherit', fontSize: 13,
          fontWeight: 600, color: 'var(--color-primary)', cursor: 'pointer' }}>
        {scanning ? 'Reading the label…' : 'Scan again'}
      </button>
    </div>
  ) : null;

  const aiCard = aiResult && !aiError ? (
    <div className="fs-ai">
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 14, fontWeight: 600 }}>
        <Sparkles style={iconSm} /> AI guess · {aiResult.portion}
      </div>
      <div style={{ fontSize: 13, lineHeight: 1.45, color: 'var(--color-foreground)' }}>{aiResult.reasoning}</div>
      <div className="fs-meta">Filled as &ldquo;per 1 serving&rdquo; — change anything that looks off.</div>
    </div>
  ) : null;

  const scanAiErrors = (
    <>
      {scanError && <div className="fs-err">{scanError}</div>}
      {aiError && <div className="fs-err">{aiError}</div>}
      {aiNameHint && !form.name.trim() && (
        <div className="fs-meta" style={{ whiteSpace: 'normal' }}>Type the food&rsquo;s name first, then AI can guess it.</div>
      )}
    </>
  );

  const nameField = (
    <label className="fs-field">
      <span className="fs-label">Name</span>
      <input ref={nameInputRef} className="fs-input" type="text" value={form.name} placeholder="e.g. Chicken breast"
        onChange={(e) => set('name', e.target.value)} />
      {errors.name && <span style={errText}>{errors.name}</span>}
    </label>
  );

  const servingField = (
    <NumBox label="Serving size" value={form.serving_size_g} onChange={(v) => set('serving_size_g', v)}
      unit="g" placeholder="optional" />
  );

  const unitSeg = (
    <div style={{ display: 'flex', gap: 8, alignItems: 'stretch' }}>
      <div style={{ flex: 1, minWidth: 0, display: 'flex' }}>
        <div style={{ flex: 1 }}>
          <Seg label="Numbers are per" value={form.base_unit} onChange={changeUnit}
            options={[
              { value: 'servings', label: form.base_unit === 'servings' && amountNum !== 1 ? `${form.base_amount || 0} serv.` : wide ? '1 serving' : 'Serving' },
              { value: 'grams', label: form.base_unit === 'grams' ? `${form.base_amount || 0} g` : '100 g' },
              { value: 'ml', label: form.base_unit === 'ml' ? `${form.base_amount || 0} ml` : '100 ml' },
            ]} />
        </div>
      </div>
      <label className="fs-num" style={{ width: 112, flex: 'none', height: 'auto', minHeight: 44 }} aria-label="Amount">
        <input type="number" inputMode="decimal" min={1} step="any" value={form.base_amount} placeholder="1"
          onChange={(e) => set('base_amount', e.target.value)} />
        <span className="u">{unitShort === 'servings' ? 'serv.' : unitShort}</span>
      </label>
    </div>
  );

  const numbers = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="fs-field">
        <span className="fs-label">Numbers are per</span>
        {unitSeg}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1.6fr 1fr', gap: 10 }}>
        <NumBox big label={<>Calories <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500 }}>· per {perLabel}</span></>}
          value={form.calories_per_100g} onChange={setCalories} unit="kcal" step="0.1" />
        <NumBox big label="Energy" value={kjValue} onChange={setKj} unit="kJ" step="1" />
      </div>
      {errors.calories_per_100g && <span style={errText}>{errors.calories_per_100g}</span>}
      <div style={{ display: 'grid', gridTemplateColumns: macroCols4 ? 'repeat(4, minmax(0, 1fr))' : 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
        <NumBox label="Protein" value={form.protein_per_100g} onChange={(v) => set('protein_per_100g', v)} unit="g" step="0.1" />
        <NumBox label="Carbs" value={form.carbs_per_100g} onChange={(v) => set('carbs_per_100g', v)} unit="g" step="0.1" />
        <NumBox label="Fat" value={form.fat_per_100g} onChange={(v) => set('fat_per_100g', v)} unit="g" step="0.1" />
        <NumBox label="Fibre" value={form.fiber_per_100g} onChange={(v) => set('fiber_per_100g', v)} unit="g" step="0.1" />
      </div>
      {(per100 || protPer100kcal != null) && (
        <div className="fs-card" style={{ padding: '10px 14px', display: 'flex', gap: 14, flexWrap: 'wrap' }}>
          {per100 && (
            <div style={{ flex: '1 1 150px', minWidth: 0 }}>
              <div className="fs-label">Per 100 {per100Unit}</div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 15, fontWeight: 600, marginTop: 4 }}>
                {Math.round(per100.kcal)} <span className="fs-meta">kcal</span>
                {per100.protein != null && <> · {fmt1(per100.protein)} <span className="fs-meta">g protein</span></>}
              </div>
            </div>
          )}
          {protPer100kcal != null && ppkRating && (
            <div style={{ flex: '1 1 150px', minWidth: 0 }}>
              <div className="fs-label">Protein per 100 kcal</div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 15, fontWeight: 600, marginTop: 4, color: ppkRating.color }}>
                {fmt1(protPer100kcal)} g · {ppkRating.text}
              </div>
            </div>
          )}
        </div>
      )}
      {split && (
        <div className="fs-card" style={{ padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 12 }}>
          <span className="fs-meta" style={{ flex: 'none' }}>Split</span>
          <div className="fs-bar" style={{ flex: 1, display: 'flex' }}>
            <div style={{ width: `${split.p}%`, background: 'var(--color-success)', borderRadius: 0 }} />
            <div style={{ width: `${split.c}%`, background: 'var(--color-warning)', borderRadius: 0 }} />
            <div style={{ width: `${split.f}%`, background: 'color-mix(in srgb, var(--color-warning) 55%, var(--color-critical))', borderRadius: 0 }} />
          </div>
          <span className="fs-meta" style={{ flex: 'none', fontFamily: 'var(--font-mono)' }}>
            P {split.p} · C {split.c} · F {split.f}%
          </span>
        </div>
      )}
    </div>
  );

  const saveLabel = saving ? 'Saving…'
    : editingFood ? 'Save changes'
    : addToJournal ? 'Save and log'
    : 'Save food';
  const saveBtn = (
    <button type="button" className="fs-btn" style={{ width: '100%', flex: wide ? 1 : undefined }}
      onClick={() => handleSubmit(addToJournal)} disabled={saving}>
      {saveLabel}
    </button>
  );

  const logRow = canLog ? (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      {wide && <Toggle on={addToJournal} onChange={setAddToJournal} label="Also log to a meal" />}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.25 }}>Also log to {MEAL_LABELS[journalMealType]}</div>
        <div className="fs-meta">
          {addToJournal ? `${journalServings || 0} ${servingsNum === 1 ? 'serving' : 'servings'} · today` : 'Off'}
        </div>
      </div>
      {addToJournal && (
        <Stepper value={servingsNum} step={0.5} onChange={(n) => setJournalServings(String(n))} />
      )}
      {!wide && <Toggle on={addToJournal} onChange={setAddToJournal} label="Also log to a meal" />}
    </div>
  ) : null;

  const mealPick = canLog && addToJournal ? (
    <Seg small label="Meal" value={journalMealType} onChange={setJournalMealType}
      options={MEAL_TYPES.map((m) => ({ value: m, label: MEAL_LABELS[m] }))} />
  ) : null;

  const action = (
    <>
      {serverError && <div className="fs-err">{serverError}</div>}
      {mealPick}
      {logRow}
      {saveBtn}
    </>
  );

  const scanAiButtons = isNew ? (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
      <button type="button" className="fs-btn2 blue" onClick={openScan} disabled={scanning}
        style={{ height: 56, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, fontWeight: 600 }}>
        {scanBtnInner}
      </button>
      <button type="button" className="fs-btn2 ai" onClick={aiClick} disabled={aiEstimating}
        style={{ height: 56, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, fontWeight: 600 }}>
        {aiBtnInner('AI guess')}
      </button>
    </div>
  ) : null;

  const leftWide = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {isNew && (scanCard ?? (
        <button type="button" className="fs-btn2 blue dashed" onClick={openScan} disabled={scanning}
          style={{ height: 96, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, fontWeight: 600 }}>
          {scanBtnInner}
        </button>
      ))}
      {isNew && (
        <button type="button" className="fs-btn2 ai" onClick={aiClick} disabled={aiEstimating}
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, fontWeight: 600 }}>
          {aiBtnInner(scanResult ? 'Let AI guess instead' : 'Let AI guess')}
        </button>
      )}
      {scanAiErrors}
      {aiCard}
      {nameField}
      {servingField}
    </div>
  );

  const phoneBody = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {scanAiButtons}
      {scanAiErrors}
      {scanCard}
      {aiCard}
      {nameField}
      {numbers}
      {servingField}
      {/* room so the floating tray never covers the last field */}
      <div style={{ height: 8 }} />
    </div>
  );

  return (
    <FoodSheet
      isOpen={isOpen}
      onClose={onClose}
      title={editingFood ? 'Edit food' : 'New food'}
      subtitle={editingFood ? 'Change anything, then save' : 'Fill it in, scan the label, or let AI guess'}
      padded
      side={numbers}
      sideFoot={wide ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {serverError && <div className="fs-err">{serverError}</div>}
          {mealPick}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {logRow && <div style={{ flex: 1.3, minWidth: 0 }}>{logRow}</div>}
            {saveBtn}
          </div>
        </div>
      ) : undefined}
      tray={action}
      sideWidth={sideWide ? 520 : 380}
    >
      {scanInput}
      {wide ? leftWide : phoneBody}
    </FoodSheet>
  );
}

