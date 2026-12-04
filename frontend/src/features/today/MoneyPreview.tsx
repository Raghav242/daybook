import { ArrowRight, Coins } from 'lucide-react';
import { money, monthLabel } from '../../shared/domain';
import type { MoneyLine, MoneySummary } from './model';

/** This month's recorded spending per currency, with a budget meter only where a budget applies. */
export function MoneyPreview({ summary, onRecord }: { summary: MoneySummary; onRecord: () => void }) {
  const month = monthLabel(summary.month);
  const { primary } = summary;
  return <section className="preview money-preview" aria-labelledby="money-title">
    <div className="preview-head">
      <h2 id="money-title" className="preview-title"><Coins size={20} strokeWidth={1.8} aria-hidden="true" />Money</h2>
      <a className="view-all" href="#money">Overview<ArrowRight size={14} aria-hidden="true" /></a>
    </div>
    {primary ? <Primary line={primary} month={month} /> : <div className="money-empty">
      <p>No spending recorded in {month}.</p>
      <button className="text-button" onClick={onRecord}>Record an expense</button>
    </div>}
    {(summary.others.length > 0 || summary.bills.length > 0) && <ul className="money-notes">
      {summary.others.map(other => <li key={other.currency}>{money(other.spent, other.currency)} spent in {other.currency}{status(other)}</li>)}
      {summary.bills.map(b => <li key={'b' + b.currency} className="muted">{b.count} unpaid {b.count === 1 ? 'bill' : 'bills'} · {money(b.amount, b.currency)} still due</li>)}
    </ul>}
  </section>;
}

function status(line: MoneyLine) {
  const b = line.budget;
  if (b.kind === 'over') return ' · ' + money(String(-Number(b.remaining)), line.currency) + ' over budget';
  if (b.kind === 'under' || b.kind === 'near') return ' · ' + b.percent + '% of budget';
  if (b.kind === 'zero') return ' · over a zero budget';
  return '';
}

function Primary({ line, month }: { line: MoneyLine; month: string }) {
  const b = line.budget;
  const over = line.overCategories;
  return <div className="money-figure">
    <p className="money-amount"><strong>{money(line.spent, line.currency)}</strong> spent</p>
    <p className="money-context">in {month} · {line.currency}</p>
    {(b.kind === 'under' || b.kind === 'near' || b.kind === 'over') && <div className={'budget-meter ' + b.kind}>
      <div className="budget-meter-label">
        <span id="budget-meter-label">{money(b.used, line.currency)} of {money(b.budgeted, line.currency)} budgeted</span>
        <span className="budget-percent">{b.percent}%</span>
      </div>
      <div className="meter" role="meter" aria-labelledby="budget-meter-label" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(b.percent, 100)} aria-valuetext={b.percent + '% of budgeted amount used'}>
        <span style={{ width: Math.min(b.percent, 100) + '%' }} />
      </div>
      {b.kind === 'over' && <p className="money-warn">{money(String(-Number(b.remaining)), line.currency)} over budget</p>}
    </div>}
    {b.kind === 'none' && <p className="money-note">No budget set for {line.currency}. <a href="#budgets">Set a budget</a></p>}
    {over.length > 0 && <p className="money-warn">{over.length === 1 ? over[0].category + ' is over budget' : over.length + ' categories are over budget'}</p>}
    {b.kind !== 'none' && Number(line.unbudgeted) > 0 && <p className="money-note">{money(line.unbudgeted, line.currency)} spent outside budgets</p>}
  </div>;
}
