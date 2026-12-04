import { ShoppingCart, Utensils } from 'lucide-react';
import type { MealPlanEntry } from '../../shared/api/contracts';
import { Illustration } from './Illustration';
import meal from '../../assets/illustrations/meal.svg';

interface Props {
  title: string; mealsOn: boolean; groceriesOn: boolean;
  dinners?: MealPlanEntry[]; loading: boolean; groceries: number;
}

/** The selected day's dinner from the meal plan, and the grocery list's open items. */
export function MealPreview({ title, mealsOn, groceriesOn, dinners, loading, groceries }: Props) {
  const dinner = dinners?.[0];
  return <section className="preview meal-preview" aria-labelledby="meal-title">
    <Illustration src={meal} width={220} height={140} className="meal-art" />
    <div className="meal-body">
      <h2 id="meal-title" className="preview-title"><Utensils size={20} strokeWidth={1.8} aria-hidden="true" />{mealsOn ? title : 'Groceries'}</h2>
      {mealsOn && (loading ? <p className="meal-name muted">Checking the meal plan…</p>
        : dinner ? <>
          <p className="meal-name"><a href="#meals">{dinner.recipe_name}</a></p>
          <p className="meal-meta">Dinner · serves {dinner.servings}{dinners!.length > 1 && ' · +' + (dinners!.length - 1) + ' more'}</p>
        </> : <>
          <p className="meal-name quiet-name">No dinner planned</p>
          <a className="button secondary small" href="#meals">Plan dinner</a>
        </>)}
      {groceriesOn && <a className="meal-groceries" href="#groceries"><ShoppingCart size={16} strokeWidth={1.8} aria-hidden="true" />
        {groceries === 0 ? 'Your grocery list is clear' : groceries + (groceries === 1 ? ' item' : ' items') + ' on your grocery list'}</a>}
    </div>
  </section>;
}
