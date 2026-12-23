import { useRef, useState, type ReactNode } from 'react';
import { Download, Settings, Trash2, Upload } from 'lucide-react';

import type { QuickListKind } from '@/components/meal-logger/logger-helpers';
import { countLabel } from '@/lib/food-amount';
import type { MealTemplate, QuickFood, QuickListsState } from '@/lib/logger-quicklists';

type ExportableQuickListKind = Exclude<QuickListKind, 'recents'>;

export type QuickListsPanelProps = {
  filtered: QuickListsState;
  hasRecents: boolean;
  search: Record<QuickListKind, string>;
  onSearchChange: (kind: QuickListKind, value: string) => void;
  settingsOpen: QuickListKind | null;
  onToggleSettings: (kind: QuickListKind) => void;
  onExport: (kind: ExportableQuickListKind) => void;
  onImport: (kind: ExportableQuickListKind, file: File | null) => void;
  onAddFoods: (foods: QuickFood[], triggerText: string) => void;
  onRemoveFavorite: (foodId: string) => void;
  onClearRecents: () => void;
  onRenameTemplate: (template: MealTemplate) => void;
  onDeleteTemplate: (templateId: string) => void;
  onUseTemplate: (template: MealTemplate) => void;
};

type ListSectionProps = {
  title: string;
  settingsLabel: string;
  settingsOpen: boolean;
  onToggleSettings: () => void;
  settings: ReactNode;
  searchLabel: string;
  searchValue: string;
  onSearchChange: (value: string) => void;
  /** Shown when the list has no rows and nothing is typed in the search box. */
  emptyText?: string;
  /** Past `rowsShown`, the rest wait behind Show more. */
  rows: ReactNode[];
};

const rowsShown = 5;

function ListSection({
  title,
  settingsLabel,
  settingsOpen,
  onToggleSettings,
  settings,
  searchLabel,
  searchValue,
  onSearchChange,
  emptyText,
  rows,
}: ListSectionProps) {
  const [showAll, setShowAll] = useState(false);
  const isEmpty = !rows.length;
  const searching = searchValue.trim().length > 0;

  return (
    <section className="py-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[0.9375rem] font-semibold text-slate-950">{title}</h3>
        <button
          type="button"
          onClick={onToggleSettings}
          aria-expanded={settingsOpen}
          className="-mr-3 inline-grid h-11 w-11 place-items-center rounded-full mm-secondary"
          aria-label={settingsLabel}
        >
          <Settings className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {settingsOpen ? <div className="mb-3 flex flex-wrap gap-2">{settings}</div> : null}
      {!isEmpty || searching ? (
        <input
          type="search"
          aria-label={searchLabel}
          value={searchValue}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder={searchLabel}
          className="app-input px-3"
        />
      ) : null}
      {isEmpty ? <p className="mt-1 text-sm leading-6 mm-secondary">{searching ? `Nothing here matches “${searchValue.trim()}”.` : emptyText}</p> : <ul className="mm-list mt-1">{showAll ? rows : rows.slice(0, rowsShown)}</ul>}
      {!showAll && rows.length > rowsShown ? (
        <button type="button" onClick={() => setShowAll(true)} className="mm-link text-sm">Show more</button>
      ) : null}
    </section>
  );
}

function ListRow({ name, detail, children }: { name: string; detail: string; children: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5">
      <div className="min-w-0 flex-1 basis-40">
        <p className="text-sm font-medium text-slate-950">{name}</p>
        <p className="mm-numeric mt-0.5 text-[0.8125rem] mm-secondary">{detail}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1">{children}</div>
    </li>
  );
}

const quietButton = 'min-h-11 rounded-[10px] px-3 text-sm font-medium text-slate-700';
const addButton = 'app-button-secondary px-4 text-sm font-medium';
const settingsButton = 'app-button-secondary inline-flex items-center gap-2 px-3 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60';

function foodDetail(food: QuickFood) {
  return `${Math.round(food.calories)} calories, ${Math.round(food.protein)} g protein`;
}

function ExportImport({ kind, onExport, onImport }: { kind: ExportableQuickListKind } & Pick<QuickListsPanelProps, 'onExport' | 'onImport'>) {
  const importRef = useRef<HTMLInputElement | null>(null);

  return (
    <>
      <button type="button" onClick={() => onExport(kind)} className={settingsButton}>
        <Download className="h-4 w-4" aria-hidden="true" />
        Export {kind}
      </button>
      <button type="button" onClick={() => importRef.current?.click()} className={settingsButton}>
        <Upload className="h-4 w-4" aria-hidden="true" />
        Import {kind}
      </button>
      <input
        ref={importRef}
        type="file"
        accept="application/json,.json"
        aria-label={`Import ${kind} file`}
        className="hidden"
        onChange={(event) => {
          onImport(kind, event.target.files?.[0] ?? null);
          event.currentTarget.value = '';
        }}
      />
    </>
  );
}

/** Favorite foods, recent foods and saved meal templates. */
export function QuickListsPanel({
  filtered,
  hasRecents,
  search,
  onSearchChange,
  settingsOpen,
  onToggleSettings,
  onExport,
  onImport,
  onAddFoods,
  onRemoveFavorite,
  onClearRecents,
  onRenameTemplate,
  onDeleteTemplate,
  onUseTemplate,
}: QuickListsPanelProps) {
  return (
    <div className="mm-list">
      <ListSection
        title="Favorites"
        settingsLabel="Favorites settings"
        settingsOpen={settingsOpen === 'favorites'}
        onToggleSettings={() => onToggleSettings('favorites')}
        settings={<ExportImport kind="favorites" onExport={onExport} onImport={onImport} />}
        searchLabel="Search favorites"
        searchValue={search.favorites}
        onSearchChange={(value) => onSearchChange('favorites', value)}
        emptyText="None yet. Open a food while you review a meal to add it."
        rows={filtered.favorites.map((food) => (
          <ListRow key={food.id} name={food.name} detail={foodDetail(food)}>
            <button type="button" onClick={() => onRemoveFavorite(food.id)} className={quietButton}>
              Remove
            </button>
            <button type="button" onClick={() => onAddFoods([food], `Add favorite: ${food.name}`)} className={addButton}>
              Add
            </button>
          </ListRow>
        ))}
      />

      {hasRecents ? (
        <ListSection
          title="Recent foods"
          settingsLabel="Recent foods settings"
          settingsOpen={settingsOpen === 'recents'}
          onToggleSettings={() => onToggleSettings('recents')}
          settings={
            <button type="button" onClick={onClearRecents} className={settingsButton}>
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Clear recent foods
            </button>
          }
          searchLabel="Search recent foods"
          searchValue={search.recents}
          onSearchChange={(value) => onSearchChange('recents', value)}
          rows={filtered.recents.map((food) => (
            <ListRow key={food.id} name={food.name} detail={foodDetail(food)}>
              <button type="button" onClick={() => onAddFoods([food], `Add recent: ${food.name}`)} className={addButton}>
                Add
              </button>
            </ListRow>
          ))}
        />
      ) : null}

      <ListSection
        title="Meal templates"
        settingsLabel="Template settings"
        settingsOpen={settingsOpen === 'templates'}
        onToggleSettings={() => onToggleSettings('templates')}
        settings={<ExportImport kind="templates" onExport={onExport} onImport={onImport} />}
        searchLabel="Search templates"
        searchValue={search.templates}
        onSearchChange={(value) => onSearchChange('templates', value)}
        emptyText="None yet. Choose More while you review a meal to save one."
        rows={filtered.templates.map((template) => (
          <ListRow key={template.id} name={template.name} detail={countLabel(template.foods.length, 'food')}>
            <button type="button" onClick={() => onRenameTemplate(template)} className={quietButton}>
              Rename
            </button>
            <button type="button" onClick={() => onDeleteTemplate(template.id)} className={quietButton}>
              Delete
            </button>
            <button type="button" onClick={() => onUseTemplate(template)} className={addButton}>
              Add
            </button>
          </ListRow>
        ))}
      />
    </div>
  );
}
