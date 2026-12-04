import { ShoppingCart, Utensils } from 'lucide-react';
import type { MealPlanEntry } from '../../shared/api/contracts';
import { mealNames } from '../../shared/domain';
import { Illustration } from './Illustration';
import meal from '../../assets/illustrations/meal.svg';

/** Meals listed before linking to the rest of the plan. */
const SHOWN = 4;

interface Props {
  title: string; mealsOn: boolean; groceriesOn: boolean;
  meals?: MealPlanEntry[]; loading: boolean; groceries: number;
}

/** Every meal planned for the selected day, in meal order, and the grocery list's open items. */
export function MealPreview({ title, mealsOn, groceriesOn, meals, loading, groceries }: Props) {
  const shown = meals?.slice(0, SHOWN) || [];
  const more = (meals?.length || 0) - shown.length;
  return <section className="preview meal-preview" aria-labelledby="meal-title">
    <Illustration src={meal} width={220} height={140} className="meal-art" />
    <div className="meal-body">
      <h2 id="meal-title" className="preview-title"><Utensils size={20} strokeWidth={1.8} aria-hidden="true" />{mealsOn ? title : 'Groceries'}</h2>
      {mealsOn && (loading ? <p className="meal-loading">Checking the meal plan…</p>
        : shown.length ? <>
          <ul className={'meal-list' + (shown.length === 1 ? ' single' : '')}>{shown.map(entry => <li key={entry.id}>
            <span className="meal-label">{mealNames[entry.meal]}</span>
            <a className="meal-name" href="#meals">{entry.recipe_name}</a>
            <span className="meal-meta">Serves {entry.servings}</span>
          </li>)}</ul>
          {more > 0 && <a className="view-all" href="#meals">{more} more in the meal plan</a>}
        </> : <>
          <p className="meal-empty">No meals planned</p>
          <a className="button secondary small" href="#meals">Plan meals</a>
        </>)}
      {groceriesOn && <a className="meal-groceries" href="#groceries"><ShoppingCart size={16} strokeWidth={1.8} aria-hidden="true" />
        {groceries === 0 ? 'Your grocery list is clear' : groceries + (groceries === 1 ? ' item' : ' items') + ' on your grocery list'}</a>}
    </div>
  </section>;
}
