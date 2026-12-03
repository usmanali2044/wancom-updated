import { planTerm, rupees } from '../lib/publicConnections.js';

export function ConnectionPlanPrice({ plan }) {
  return <div>
    <dt>{planTerm(plan)}</dt>
    <dd className="connection-plan-price">
      {plan.discount && <span className="connection-plan-savings">
        <del>{rupees(plan.pricePkr)}</del>
        <span>{plan.discount.type === 'percentage'
          ? `${plan.discount.value}% off`
          : `${rupees(plan.discount.amountPkr)} off`}</span>
      </span>}
      <strong>{rupees(plan.netPricePkr ?? plan.pricePkr)}</strong>
    </dd>
  </div>;
}
