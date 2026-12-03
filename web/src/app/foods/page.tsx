'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useOpenParam } from '@/lib/useOpenParam';
import {
  Plus,
  Pencil,
  Trash2,
  Search,
  BookOpen,
  X,
  ChevronDown,
  Apple,
} from 'lucide-react';
import {
  GlassButton,
  GlassInput,
  GlassModal,
  Pill,
  MicroLabel,
  MonoNum,
  EmptyState,
} from '@/components/ui';
import {
  FOOD_TAGS,
  TAG_TONES,
  TAG_ICONS,
  inferTag,
  unitLabel,
} from '@/lib/foodTags';
import type { FoodTag } from '@/lib/foodTags';
import { getFoods, deleteFood, addJournalEntry } from '@/lib/api';
import type { Food, MealType } from '@/lib/types';
import { useSocketEvent } from '@/lib/useSocketEvent';
import { useIsNarrow } from '@/lib/useIsNarrow';
import { useBackClose } from '@/lib/backClose';
import { MealBar } from '@/components/food/FoodSheet';

import { FoodModal } from '@/components/food/FoodModal';

const MEAL_TYPES: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];
const MEAL_LABELS: Record<MealType, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
};

// Shared style for native <select>s in this file — matches GlassInput's
// shape so the modal dropdowns sit next to other fields without looking
// out of place. appearance-none + custom ChevronDown so the closed
// state is consistent across browsers.
const selectStyle: React.CSSProperties = {
  width: '100%',
  height: 38,
  padding: '0 32px 0 12px',
  background: 'var(--color-surface)',
  border: '1px solid var(--color-border)',
  borderRadius: 4,
  color: 'var(--color-foreground)',
  fontFamily: 'inherit',
  fontSize: 14,
  appearance: 'none',
  WebkitAppearance: 'none',
  MozAppearance: 'none',
  outline: 'none',
};

// ─── Skeleton ─────────────────────────────────────────────────────────────────

function FoodSkeleton() {
  return (
    <div className="space-y-3">
      {Array.from({ length: 5 }).map((_, i) => (
        <div key={i} className="skeleton h-16 rounded-3xl" />
      ))}
    </div>
  );
}

// ─── Delete Confirm Modal ──────────────────────────────────────────────────────

interface DeleteModalProps {
  isOpen: boolean;
  onClose: () => void;
  food: Food | null;
  onDeleted: (id: number) => void;
}

function DeleteModal({ isOpen, onClose, food, onDeleted }: DeleteModalProps) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  async function handleConfirm() {
    if (!food) return;
    setDeleting(true);
    setError('');
    try {
      await deleteFood(food.id);
      onDeleted(food.id);
      onClose();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to delete');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <GlassModal isOpen={isOpen} onClose={onClose} title="Delete Food" size="sm">
      <div className="space-y-4">
        <p className="text-gray-700 dark:text-white/70 text-sm">
          Are you sure you want to delete <span className="text-gray-900 dark:text-white font-semibold">{food?.name}</span>?
          This cannot be undone.
        </p>
        {error && <p className="text-sm text-red-400">{error}</p>}
        <div className="flex gap-3">
          <GlassButton variant="default" className="flex-1" onClick={onClose}>Cancel</GlassButton>
          <GlassButton variant="danger" className="flex-1" onClick={handleConfirm} disabled={deleting}>
            {deleting ? 'Deleting…' : 'Delete'}
          </GlassButton>
        </div>
      </div>
    </GlassModal>
  );
}

// ─── Add to Journal Modal ────────────────────────────────────────────────────

interface AddToJournalModalProps {
  food: Food | null;
  isOpen: boolean;
  onClose: () => void;
  onAdd: (food: Food, mealType: MealType, servings: number) => void;
}

function AddToJournalModal({ food, isOpen, onClose, onAdd }: AddToJournalModalProps) {
  const [mealType, setMealType] = useState<MealType>('breakfast');
  const [servings, setServings] = useState('1');

  function handleAdd() {
    if (!food) return;
    const sv = parseFloat(servings) || 1;
    onAdd(food, mealType, sv);
    setServings('1');
    onClose();
  }

  const sv = parseFloat(servings) || 0;
  const calories = food ? (food.calories_per_100g ?? food.calories ?? 0) * sv : 0;
  const protein = food ? (food.protein_per_100g ?? food.protein ?? 0) * sv : 0;

  return (
    <GlassModal isOpen={isOpen} onClose={onClose} title="Add to Journal" size="sm">
      <div className="space-y-4">
        {food && (
          <div className="px-4 py-3 rounded-2xl bg-white/5 border border-white/10">
            <p className="font-medium text-white">{food.name}</p>
            <p className="text-xs text-white/50 mt-0.5">
              {Math.round(calories)} kcal · {protein.toFixed(1)}g protein
            </p>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-white/60 pl-1">Meal</label>
          <div className="relative">
            <select
              value={mealType}
              onChange={(e) => setMealType(e.target.value as MealType)}
              style={selectStyle}
              className="cursor-pointer"
            >
              {MEAL_TYPES.map((m) => (
                <option key={m} value={m}>{MEAL_LABELS[m]}</option>
              ))}
            </select>
            <ChevronDown
              style={{
                position: 'absolute',
                right: 10,
                top: '50%',
                transform: 'translateY(-50%)',
                width: 14,
                height: 14,
                color: 'var(--color-muted-foreground)',
                pointerEvents: 'none',
              }}
            />
          </div>
        </div>
        <GlassInput
          label="Servings"
          type="number"
          inputMode="decimal"
          value={servings}
          onChange={(e) => setServings(e.target.value)}
          min={0}
          step={0.1}
          placeholder="1"
        />
        <div className="flex gap-3">
          <GlassButton variant="default" className="flex-1" onClick={onClose}>Cancel</GlassButton>
          <GlassButton variant="primary" className="flex-1" onClick={handleAdd}>
            <span className="flex items-center gap-2"><BookOpen className="w-4 h-4" /> Add to Journal</span>
          </GlassButton>
        </div>
      </div>
    </GlassModal>
  );
}
// Tag / icon mappings live in @/lib/foodTags so the AddFoodModal in the
// journal page can render the exact same table styling.

// ─── Food row (design-faithful: table row with icon, name, cal, protein, tag) ─

function FoodRow({
  food,
  selected,
  onSelect,
  showTag = true,
}: {
  food: Food;
  selected: boolean;
  onSelect: () => void;
  showTag?: boolean;
}) {
  const [hover, setHover] = useState(false);
  const cal = food.calories ?? food.calories_per_100g ?? 0;
  const protein = food.protein ?? food.protein_per_100g ?? 0;
  const tag = inferTag(food);
  const IconCmp = tag ? TAG_ICONS[tag] : Apple;

  return (
    <tr
      onClick={onSelect}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      style={{
        cursor: 'pointer',
        background: selected
          ? 'var(--color-badge-bg)'
          : hover
          ? 'var(--color-surface-warm)'
          : 'transparent',
        transition: 'background 120ms',
      }}
    >
      <td style={{ ...TD_STYLE, overflow: 'hidden' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            minWidth: 0,
          }}
        >
          <span
            style={{
              width: 28,
              height: 28,
              borderRadius: 6,
              background: 'var(--color-surface-warm)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: '1px solid var(--color-border)',
              flexShrink: 0,
            }}
          >
            <IconCmp
              style={{ width: 13, height: 13, color: 'var(--color-muted-foreground)' }}
            />
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div
              style={{
                // Up to two lines, so long names are readable on phones
                fontSize: 14,
                fontWeight: 500,
                lineHeight: '19px',
                overflow: 'hidden',
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical',
              }}
            >
              {food.name}
            </div>
            <div
              style={{
                fontSize: 11,
                color: 'var(--color-muted-foreground)',
                marginTop: 1,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {unitLabel(food)}
            </div>
          </div>
        </div>
      </td>
      <td style={{ ...TD_STYLE, textAlign: 'right' }}>
        <MonoNum size={14}>{cal}</MonoNum>
        <span style={{ fontSize: 11, color: 'var(--color-muted-foreground)', marginLeft: 2 }}>
          kcal
        </span>
      </td>
      <td style={{ ...TD_STYLE, textAlign: 'right' }}>
        <MonoNum size={14}>{protein}</MonoNum>
        <span style={{ fontSize: 11, color: 'var(--color-muted-foreground)', marginLeft: 2 }}>g</span>
      </td>
      {showTag && (
        <td style={TD_STYLE}>
          {tag ? (
            <Pill tone={TAG_TONES[tag]}>{tag}</Pill>
          ) : (
            <span style={{ fontSize: 12, color: 'var(--color-muted-foreground)' }}>
              —
            </span>
          )}
        </td>
      )}
    </tr>
  );
}

const TD_STYLE: React.CSSProperties = {
  padding: '10px 12px',
  borderBottom: '1px solid var(--color-border)',
  verticalAlign: 'middle',
};

const TH_STYLE: React.CSSProperties = {
  padding: '10px 12px',
  textAlign: 'left',
  fontSize: 10,
  fontWeight: 600,
  textTransform: 'uppercase',
  letterSpacing: '0.06em',
  color: 'var(--color-muted-foreground)',
  borderBottom: '1px solid var(--color-border)',
};

// ─── Detail panel (right column) ──────────────────────────────────────────────

function defaultMealForNow(): MealType {
  const h = new Date().getHours();
  if (h < 11) return 'breakfast';
  if (h < 15) return 'lunch';
  if (h < 17) return 'snack';
  return 'dinner';
}

function FoodDetail({
  food,
  onAddToJournal,
  onEdit,
  onDelete,
  onQuickLog,
  inSheet = false,
}: {
  food: Food | null;
  onAddToJournal: (food: Food) => void;
  onEdit: (food: Food) => void;
  onDelete: (food: Food) => void;
  onQuickLog: (food: Food, servings: number, meal: MealType) => Promise<void>;
  /** Phones: shown inside the bottom sheet, so no card chrome of its own. */
  inSheet?: boolean;
}) {
  const [logging, setLogging] = useState<number | null>(null);
  const [justLogged, setJustLogged] = useState<number | null>(null);
  const [meal, setMeal] = useState<MealType>(defaultMealForNow);

  async function handleQuickServing(s: number) {
    if (!food) return;
    setLogging(s);
    try {
      await onQuickLog(food, s, meal);
      setJustLogged(s);
      setTimeout(() => setJustLogged(null), 1400);
    } finally {
      setLogging(null);
    }
  }

  if (!food) {
    return (
      <div
        style={{
          background: 'var(--color-surface)',
          border: '1px solid var(--color-border)',
          borderRadius: 12,
          boxShadow: 'var(--shadow-card)',
          padding: 24,
          color: 'var(--color-muted-foreground)',
          fontSize: 13,
          textAlign: 'center',
        }}
      >
        Pick a food to see details.
      </div>
    );
  }

  const cal = food.calories ?? food.calories_per_100g ?? 0;
  const protein = food.protein ?? food.protein_per_100g ?? 0;
  const carbs = food.carbs_per_100g ?? null;
  const fat = food.fat_per_100g ?? null;
  const tag = inferTag(food);
  const IconCmp = tag ? TAG_ICONS[tag] : Apple;

  return (
    <div
      style={
        inSheet
          ? { padding: '4px 16px 20px' }
          : {
              background: 'var(--color-surface)',
              border: '1px solid var(--color-border)',
              borderRadius: 12,
              boxShadow: 'var(--shadow-card)',
              padding: 24,
              position: 'sticky',
              top: 32,
            }
      }
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          marginBottom: 16,
          paddingRight: inSheet ? 44 : 0, // room for the sheet's close button
        }}
      >
        <div
          style={{
            width: 44,
            height: 44,
            borderRadius: 8,
            background: 'var(--color-surface-warm)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            border: '1px solid var(--color-border)',
          }}
        >
          <IconCmp style={{ width: 20, height: 20, color: 'var(--color-muted-foreground)' }} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2
            style={{
              margin: 0,
              fontSize: 18,
              fontWeight: 700,
              letterSpacing: '-0.3px',
            }}
          >
            {food.name}
          </h2>
          <div
            style={{
              fontSize: 12,
              color: 'var(--color-muted-foreground)',
              marginTop: 2,
            }}
          >
            {unitLabel(food)}
          </div>
        </div>
        {tag && <Pill tone={TAG_TONES[tag]}>{tag}</Pill>}
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 12,
        }}
      >
        <DetailStat label="Calories" value={cal} unit="kcal" />
        <DetailStat label="Protein" value={protein} unit="g" />
        <DetailStat
          label="Carbs"
          value={carbs ?? '~'}
          unit="g"
          muted={carbs == null}
        />
        <DetailStat
          label="Fat"
          value={fat ?? '~'}
          unit="g"
          muted={fat == null}
        />
      </div>

      <div
        style={{
          borderTop: '1px solid var(--color-border)',
          marginTop: 16,
          paddingTop: 16,
        }}
      >
        <MicroLabel style={{ marginBottom: 8 }}>Log to</MicroLabel>
        <div className="fd-seg"><MealBar value={meal} onChange={setMeal} /></div>
        <MicroLabel style={{ margin: '14px 0 8px' }}>
          Quick serving · one tap logs to {MEAL_LABELS[meal].toLowerCase()}
        </MicroLabel>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 6 }}>
          {[0.5, 1, 1.5, 2].map((s) => {
            const isLogging = logging === s;
            const isSuccess = justLogged === s;
            return (
              <button
                key={s}
                type="button"
                onClick={() => handleQuickServing(s)}
                disabled={logging !== null}
                className="cursor-pointer"
                style={{
                  minHeight: 44,
                  padding: '6px 4px',
                  fontSize: 13,
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                  background: isSuccess
                    ? 'var(--color-success)'
                    : isLogging
                    ? 'var(--color-primary)'
                    : 'var(--color-surface-warm)',
                  color: isSuccess || isLogging
                    ? 'var(--color-primary-foreground)'
                    : 'var(--color-foreground)',
                  border:
                    '1px solid ' +
                    (isSuccess
                      ? 'var(--color-success)'
                      : isLogging
                      ? 'var(--color-primary)'
                      : 'var(--color-border)'),
                  borderRadius: 4,
                  fontFamily: 'inherit',
                  transition: 'background 160ms, border-color 160ms',
                  opacity: logging !== null && !isLogging ? 0.5 : 1,
                }}
              >
                {isSuccess ? '✓ ' : ''}
                {s}×{' '}
                <span
                  style={{
                    fontFamily: 'var(--font-mono)',
                    opacity: 0.7,
                    marginLeft: 4,
                  }}
                >
                  {Math.round(cal * s)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div
        style={{
          borderTop: '1px solid var(--color-border)',
          marginTop: 16,
          paddingTop: 16,
          display: 'flex',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <GlassButton
          variant="primary"
          size="sm"
          className="tap44 grow"
          onClick={() => onAddToJournal(food)}
        >
          <Plus style={{ width: 14, height: 14, strokeWidth: 2.25 }} />
          Add to journal
        </GlassButton>
        <GlassButton variant="outline" size="sm" className="tap44 half" onClick={() => onEdit(food)}>
          <Pencil style={{ width: 14, height: 14, strokeWidth: 2 }} />
          Edit
        </GlassButton>
        <GlassButton variant="danger" size="sm" className="tap44 half" onClick={() => onDelete(food)}>
          <Trash2 style={{ width: 14, height: 14, strokeWidth: 2 }} />
          Delete
        </GlassButton>
      </div>
    </div>
  );
}

function DetailStat({
  label,
  value,
  unit,
  muted,
}: {
  label: string;
  value: number | string;
  unit: string;
  muted?: boolean;
}) {
  return (
    <div>
      <MicroLabel>{label}</MicroLabel>
      <div style={{ marginTop: 4 }}>
        <MonoNum size={24} style={{ opacity: muted ? 0.4 : 1 }}>
          {value}
        </MonoNum>
        <span
          style={{
            fontSize: 12,
            color: 'var(--color-muted-foreground)',
            marginLeft: 4,
          }}
        >
          {unit}
        </span>
      </div>
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function FoodsPage() {
  const isNarrow = useIsNarrow();
  const [foods, setFoods] = useState<Food[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState<FoodTag | 'All'>('All');
  const [sort, setSort] = useState<'name' | 'calories' | 'protein'>('name');
  const [selected, setSelected] = useState<number | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  useOpenParam('new', () => setModalOpen(true)); // the "+" menu's New food
  const [editingFood, setEditingFood] = useState<Food | null>(null);
  const [deletingFood, setDeletingFood] = useState<Food | null>(null);
  const [journalFood, setJournalFood] = useState<Food | null>(null);
  const [debouncedQuery, setDebouncedQuery] = useState('');
  // Under 900 px the list fills the page and a tapped food opens in a bottom sheet.
  const oneCol = useIsNarrow(900);
  const [detailOpen, setDetailOpen] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchFoods = useCallback(() => {
    getFoods()
      .then((arr) => {
        setFoods(arr);
        if (selected == null && arr.length > 0) setSelected(arr[0].id);
      })
      .catch((e: unknown) =>
        setError(e instanceof Error ? e.message : 'Failed to load')
      )
      .finally(() => setLoading(false));
  }, [selected]);

  useEffect(() => {
    fetchFoods();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useSocketEvent('food-created', fetchFoods);
  useSocketEvent('food-updated', fetchFoods);
  useSocketEvent('food-deleted', fetchFoods);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setDebouncedQuery(query), 250);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query]);

  const filtered = useMemo(() => {
    let arr = foods;
    if (tag !== 'All') arr = arr.filter((f) => inferTag(f) === tag);
    if (debouncedQuery.trim()) {
      const q = debouncedQuery.toLowerCase();
      arr = arr.filter((f) => f.name.toLowerCase().includes(q));
    }
    arr = [...arr].sort((a, b) => {
      if (sort === 'calories')
        return (
          (b.calories ?? b.calories_per_100g ?? 0) -
          (a.calories ?? a.calories_per_100g ?? 0)
        );
      if (sort === 'protein')
        return (
          (b.protein ?? b.protein_per_100g ?? 0) -
          (a.protein ?? a.protein_per_100g ?? 0)
        );
      return a.name.localeCompare(b.name);
    });
    return arr;
  }, [foods, tag, debouncedQuery, sort]);

  const selectedFood =
    foods.find((f) => f.id === selected) ?? filtered[0] ?? null;
  useBackClose(oneCol && detailOpen && !!selectedFood, () => setDetailOpen(false));

  function handleOpenAdd() {
    setEditingFood(null);
    setModalOpen(true);
  }
  function handleEdit(food: Food) {
    setEditingFood(food);
    setModalOpen(true);
  }
  function handleSaved(food: Food, isEdit: boolean) {
    if (isEdit) setFoods((prev) => prev.map((f) => (f.id === food.id ? food : f)));
    else setFoods((prev) => [food, ...prev]);
  }
  function handleDeleted(id: number) {
    setFoods((prev) => prev.filter((f) => f.id !== id));
    if (selected === id) setSelected(foods[0]?.id ?? null);
  }
  async function quickLog(f: Food, servings: number, meal: MealType) {
    const today = new Date().toLocaleString('en-CA').split(',')[0];
    await addJournalEntry({
      date: today,
      meal_type: meal,
      food_id: f.id,
      food_name_snapshot: f.name,
      quantity: servings,
      unit: 'serving',
    });
  }
  function handleAddToJournal(food: Food, mealType: MealType, servings: number) {
    const today = new Date().toLocaleString('en-CA').split(',')[0];
    addJournalEntry({
      date: today,
      meal_type: mealType,
      food_id: food.id,
      food_name_snapshot: food.name,
      quantity: servings,
      unit: 'serving',
    }).catch((e: unknown) => console.error('Failed to add to journal:', e));
  }

  return (
    <main
      className="page-mount"
      style={{
        maxWidth: 1280,
        margin: '0 auto',
        padding: '24px 16px 80px',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 4,
        }}
      >
        <h1
          style={{
            fontSize: 22,
            fontWeight: 700,
            letterSpacing: '-0.4px',
            margin: 0,
          }}
        >
          Foods
        </h1>
        <GlassButton variant="primary" size="sm" className="tap40" onClick={handleOpenAdd}>
          <Plus style={{ width: 14, height: 14, strokeWidth: 2.25 }} />
          New food
        </GlassButton>
      </div>
      <div
        style={{
          color: 'var(--color-muted-foreground)',
          marginTop: 4,
          fontSize: 14,
        }}
      >
        Your private food database.{' '}
        {!loading && foods.length > 0 && (
          <span style={{ fontFamily: 'var(--font-mono)' }}>
            {foods.length} entries.
          </span>
        )}
      </div>

      {error && (
        <div
          style={{
            marginTop: 16,
            padding: '10px 14px',
            borderRadius: 6,
            background: 'rgba(201,28,43,0.10)',
            border: '1px solid rgba(201,28,43,0.25)',
            color: 'var(--color-critical)',
            fontSize: 13,
          }}
        >
          {error}
        </div>
      )}

      <div
        className="foods-grid"
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1.5fr) minmax(340px, 1fr)',
          gap: 16,
          marginTop: 24,
        }}
      >
        {/* LEFT — Search + tag chips + table */}
        <div
          style={{
            background: 'var(--color-surface)',
            border: '1px solid var(--color-border)',
            borderRadius: 12,
            boxShadow: 'var(--shadow-card)',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              padding: '14px 16px',
              borderBottom: '1px solid var(--color-border)',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <div style={{ position: 'relative', flex: 1 }}>
              <Search
                style={{
                  position: 'absolute',
                  left: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: 14,
                  height: 14,
                  color: 'var(--color-placeholder)',
                  strokeWidth: 1.75,
                }}
              />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search foods…"
                aria-label="Search foods"
                style={{
                  width: '100%',
                  height: 44,
                  padding: '8px 10px 8px 32px',
                  background: 'var(--color-surface)',
                  border: '1px solid var(--color-border)',
                  borderRadius: 4,
                  color: 'var(--color-foreground)',
                  fontFamily: 'inherit',
                  fontSize: 16, // under 16 px an iPhone zooms the page on focus
                }}
              />
            </div>
            <select
              value={sort}
              onChange={(e) =>
                setSort(e.target.value as 'name' | 'calories' | 'protein')
              }
              aria-label="Sort"
              style={{
                height: 44,
                padding: '8px 10px',
                background: 'var(--color-surface)',
                border: '1px solid var(--color-border)',
                borderRadius: 4,
                color: 'var(--color-foreground)',
                fontFamily: 'inherit',
                fontSize: 13,
              }}
            >
              <option value="name">Sort: name</option>
              <option value="calories">Sort: calories</option>
              <option value="protein">Sort: protein</option>
            </select>
          </div>

          <div
            style={{
              padding: '10px 16px',
              borderBottom: '1px solid var(--color-border)',
              display: 'flex',
              gap: 6,
              flexWrap: 'wrap',
            }}
          >
            {FOOD_TAGS.map((t) => (
              <button
                key={t}
                onClick={() => setTag(t)}
                className="cursor-pointer"
                style={{
                  minHeight: 32,
                  padding: '4px 12px',
                  borderRadius: 9999,
                  fontSize: 12,
                  fontWeight: 600,
                  background:
                    tag === t
                      ? 'var(--color-foreground)'
                      : 'var(--color-surface-warm)',
                  color:
                    tag === t
                      ? 'var(--color-background)'
                      : 'var(--color-muted-foreground)',
                  border:
                    '1px solid ' +
                    (tag === t ? 'var(--color-foreground)' : 'var(--color-border)'),
                  fontFamily: 'inherit',
                }}
              >
                {t}
              </button>
            ))}
          </div>

          <div
            style={
              oneCol
                ? undefined
                : {
                    // Wide screens: the list scrolls inside its own panel
                    height: 'calc(100vh - 290px)',
                    minHeight: 240,
                    overflowY: 'auto',
                    overflowX: 'hidden',
                  }
            }
          >
            {loading ? (
              <div style={{ padding: 16 }}>
                {Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={i}
                    className="skeleton"
                    style={{ height: 44, marginBottom: 8, borderRadius: 6 }}
                  />
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <div style={{ padding: 24 }}>
                <EmptyState>
                  No foods match.{' '}
                  <a
                    onClick={handleOpenAdd}
                    style={{
                      color: 'var(--color-link)',
                      cursor: 'pointer',
                    }}
                  >
                    Add one.
                  </a>
                </EmptyState>
              </div>
            ) : (
              <table
                style={{
                  width: '100%',
                  tableLayout: 'fixed',
                  borderCollapse: 'collapse',
                }}
              >
                <colgroup>
                  <col />
                  <col style={{ width: 64 }} />
                  <col style={{ width: 72 }} />
                  {!isNarrow && <col style={{ width: 90 }} />}
                </colgroup>
                <thead
                  style={{
                    position: oneCol ? 'static' : 'sticky',
                    top: 0,
                    background: 'var(--color-surface)',
                    zIndex: 1,
                  }}
                >
                  <tr>
                    <th style={TH_STYLE}>Food</th>
                    <th style={{ ...TH_STYLE, textAlign: 'right' }}>Cal</th>
                    <th style={{ ...TH_STYLE, textAlign: 'right' }}>Protein</th>
                    {!isNarrow && <th style={TH_STYLE}>Tag</th>}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((f) => (
                    <FoodRow
                      key={f.id}
                      food={f}
                      selected={!oneCol && f.id === selected}
                      onSelect={() => {
                        setSelected(f.id);
                        if (oneCol) setDetailOpen(true);
                      }}
                      showTag={!isNarrow}
                    />
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* RIGHT — detail panel (wide screens) */}
        {!oneCol && (
          <FoodDetail
            food={selectedFood}
            onAddToJournal={(f) => setJournalFood(f)}
            onEdit={(f) => handleEdit(f)}
            onDelete={(f) => setDeletingFood(f)}
            onQuickLog={quickLog}
          />
        )}
      </div>

      {/* Phones: the same detail, as a sheet over the list */}
      {oneCol && detailOpen && selectedFood && (
        <div className="fs-wrap" role="dialog" aria-modal="true" aria-label={selectedFood.name}>
          <div className="fs-back" onClick={() => setDetailOpen(false)} aria-hidden="true" />
          <div className="fd-panel">
            <div className="fs-grab" />
            <button type="button" className="fs-x fd-x" onClick={() => setDetailOpen(false)} aria-label="Close">
              <X style={{ width: 18, height: 18 }} />
            </button>
            <FoodDetail
              inSheet
              food={selectedFood}
              onAddToJournal={(f) => { setDetailOpen(false); setJournalFood(f); }}
              onEdit={(f) => { setDetailOpen(false); handleEdit(f); }}
              onDelete={(f) => { setDetailOpen(false); setDeletingFood(f); }}
              onQuickLog={quickLog}
            />
          </div>
        </div>
      )}

      <style jsx>{`
        @media (max-width: 900px) {
          :global(.foods-grid) {
            grid-template-columns: minmax(0, 1fr) !important;
          }
        }
      `}</style>

      <FoodModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        editingFood={editingFood}
        onSaved={handleSaved}
        onAddToJournal={handleAddToJournal}
      />
      <DeleteModal
        isOpen={!!deletingFood}
        onClose={() => setDeletingFood(null)}
        food={deletingFood}
        onDeleted={handleDeleted}
      />
      <AddToJournalModal
        food={journalFood}
        isOpen={!!journalFood}
        onClose={() => setJournalFood(null)}
        onAdd={handleAddToJournal}
      />
    </main>
  );
}
