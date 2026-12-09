import { useId, useState, type KeyboardEvent } from 'react';
import { ChevronDown, X } from 'lucide-react';
import type { Category, TransactionKind } from '../../shared/api/contracts';

/**
 * Narrow the transactions list to one or more categories. Nothing chosen shows every category.
 * Only the categories offered for the current kind are passed in as `selected`.
 */
export function CategoryFilter({ groups, selected, onChange }: { groups: { scope: TransactionKind; title: string; options: Category[] }[]; selected: string[]; onChange: (ids: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const names = groups.flatMap(g => g.options).filter(c => selected.includes(c.id)).map(c => c.name);
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter(s => s !== id) : [...selected, id]);
  const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); } };
  if (!groups.length) return null;
  const summary = !names.length ? 'All categories' : names.length <= 2 ? names.join(', ') : names.length + ' categories';
  return <div className="category-filter" onKeyDown={escape}>
    <div className="category-filter-bar">
      <button type="button" className={'filter-toggle' + (names.length ? ' active' : '')} aria-expanded={open} aria-controls={panel} onClick={() => setOpen(o => !o)}>
        <span className="visually-hidden">Filter by category: </span>{summary}<ChevronDown size={14} aria-hidden="true" />
      </button>
      {names.length > 0 && <button type="button" className="text-button" onClick={() => onChange([])}><X size={14} aria-hidden="true" />Clear</button>}
    </div>
    {open && <div id={panel} className="category-filter-panel">
      {groups.map(g => <fieldset key={g.scope} className="category-chips">
        <legend>{g.title}</legend>
        {g.options.map(c => <label key={c.id} className={'kind-chip' + (selected.includes(c.id) ? ' selected' : '')}>
          <input type="checkbox" checked={selected.includes(c.id)} onChange={() => toggle(c.id)} />{c.name}{c.archived ? ' (archived)' : ''}
        </label>)}
      </fieldset>)}
    </div>}
  </div>;
}
