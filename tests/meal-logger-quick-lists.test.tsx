import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { QuickListsPanel, type QuickListsPanelProps } from '@/components/meal-logger/quick-lists-panel';
import type { MealTemplate, QuickFood } from '@/lib/logger-quicklists';

function buildFood(overrides?: Partial<QuickFood>): QuickFood {
  return {
    id: 'food_1',
    name: 'Greek yogurt',
    brand: 'Fage',
    servingQuantity: 1,
    servingUnit: 'cup',
    calories: 190.4,
    protein: 18.2,
    carbs: 8,
    fat: 10,
    sourceLabel: 'Verified',
    createdAt: '2026-12-01T00:00:00.000Z',
    lastUsedAt: '2026-12-01T00:00:00.000Z',
    parsedItem: {
      food_name: 'Greek yogurt',
      quantity: 1,
      unit: 'cup',
      calories: 190,
      protein: 18,
      carbs: 8,
      fat: 10,
    } as QuickFood['parsedItem'],
    ...overrides,
  };
}

function buildTemplate(overrides?: Partial<MealTemplate>): MealTemplate {
  return {
    id: 'tpl_1',
    name: 'Usual breakfast',
    foods: [buildFood(), buildFood({ id: 'food_2', name: 'Banana' })],
    createdAt: '2026-12-01T00:00:00.000Z',
    lastUsedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function renderPanel(overrides?: Partial<QuickListsPanelProps>) {
  const props: QuickListsPanelProps = {
    filtered: {
      favorites: [buildFood()],
      recents: [buildFood({ id: 'food_3', name: 'Oat milk latte' })],
      templates: [buildTemplate()],
    },
    hasRecents: true,
    search: { favorites: '', recents: '', templates: '' },
    onSearchChange: vi.fn(),
    settingsOpen: null,
    onToggleSettings: vi.fn(),
    onExport: vi.fn(),
    onImport: vi.fn(),
    onAddFoods: vi.fn(),
    onRemoveFavorite: vi.fn(),
    onClearRecents: vi.fn(),
    onRenameTemplate: vi.fn(),
    onDeleteTemplate: vi.fn(),
    onUseTemplate: vi.fn(),
    ...overrides,
  };
  render(<QuickListsPanel {...props} />);
  return props;
}

describe('quick lists panel', () => {
  it('shows each list with rounded calories, protein and template item counts', () => {
    renderPanel();

    expect(screen.getByText('Favorites')).toBeInTheDocument();
    expect(screen.getByText('Recent foods')).toBeInTheDocument();
    expect(screen.getByText('Meal templates')).toBeInTheDocument();
    expect(screen.getByText('Greek yogurt')).toBeInTheDocument();
    expect(screen.getAllByText('190 cal, 18g protein')).toHaveLength(2);
    expect(screen.getByText('Usual breakfast')).toBeInTheDocument();
    expect(screen.getByText('2 foods')).toBeInTheDocument();
  });

  it('adds a favorite or recent food into review with the matching trigger text', () => {
    const props = renderPanel();
    const addButtons = screen.getAllByRole('button', { name: 'Add' });

    fireEvent.click(addButtons[0]);
    fireEvent.click(addButtons[1]);

    expect(props.onAddFoods).toHaveBeenCalledWith([props.filtered.favorites[0]], 'Add favorite: Greek yogurt');
    expect(props.onAddFoods).toHaveBeenCalledWith([props.filtered.recents[0]], 'Add recent: Oat milk latte');
  });

  it('removes a favorite and manages templates by id', () => {
    const props = renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[2]);

    expect(props.onRemoveFavorite).toHaveBeenCalledWith('food_1');
    expect(props.onRenameTemplate).toHaveBeenCalledWith(props.filtered.templates[0]);
    expect(props.onDeleteTemplate).toHaveBeenCalledWith('tpl_1');
    expect(props.onUseTemplate).toHaveBeenCalledWith(props.filtered.templates[0]);
  });

  it('passes search text through with the list it belongs to', () => {
    const props = renderPanel();

    fireEvent.change(screen.getByLabelText('Search favorites'), { target: { value: 'fage' } });
    fireEvent.change(screen.getByLabelText('Search recent foods'), { target: { value: 'latte' } });
    fireEvent.change(screen.getByLabelText('Search templates'), { target: { value: 'break' } });

    expect(props.onSearchChange).toHaveBeenCalledWith('favorites', 'fage');
    expect(props.onSearchChange).toHaveBeenCalledWith('recents', 'latte');
    expect(props.onSearchChange).toHaveBeenCalledWith('templates', 'break');
  });

  it('toggles each settings menu and shows export and import for favorites', () => {
    const props = renderPanel({ settingsOpen: 'favorites' });

    fireEvent.click(screen.getByRole('button', { name: 'Favorites settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Template settings' }));
    expect(props.onToggleSettings).toHaveBeenCalledWith('favorites');
    expect(props.onToggleSettings).toHaveBeenCalledWith('templates');

    fireEvent.click(screen.getByRole('button', { name: /export favorites/i }));
    expect(props.onExport).toHaveBeenCalledWith('favorites');
    expect(screen.getByRole('button', { name: /import favorites/i })).toBeInTheDocument();
  });

  it('asks to clear recents, and blocks it when there are none', () => {
    const props = renderPanel({ settingsOpen: 'recents' });
    fireEvent.click(screen.getByRole('button', { name: /clear recents/i }));
    expect(props.onClearRecents).toHaveBeenCalledTimes(1);
  });

  it('disables Clear recents with no recent foods and shows each empty state', () => {
    renderPanel({ settingsOpen: 'recents', hasRecents: false, filtered: { favorites: [], recents: [], templates: [] } });

    expect(screen.getByRole('button', { name: /clear recents/i })).toBeDisabled();
    expect(screen.getByText(/^No favorite foods yet/)).toBeInTheDocument();
    expect(screen.getByText(/^No recent foods yet/)).toBeInTheDocument();
    expect(screen.getByText(/^No meal templates yet/)).toBeInTheDocument();
  });

  it('caps favorites at six and templates at four', () => {
    const favorites = Array.from({ length: 8 }, (_, index) => buildFood({ id: `fav_${index}`, name: `Favorite ${index}` }));
    const templates = Array.from({ length: 6 }, (_, index) => buildTemplate({ id: `tpl_${index}`, name: `Template ${index}` }));
    renderPanel({ filtered: { favorites, recents: [], templates } });

    expect(screen.getByText('Favorite 5')).toBeInTheDocument();
    expect(screen.queryByText('Favorite 6')).not.toBeInTheDocument();
    expect(screen.getByText('Template 3')).toBeInTheDocument();
    expect(screen.queryByText('Template 4')).not.toBeInTheDocument();
  });
});
