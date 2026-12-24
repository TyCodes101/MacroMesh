import type { Metadata } from 'next';
import Link from 'next/link';

import { foodDataCredits } from '@/lib/food-data-credits';
import { SUPPORT_EMAIL, SUPPORT_PATH } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'Where the numbers come from, MacroMesh',
  description: 'The formulas, health references and food databases behind MacroMesh calorie, protein and fat numbers.',
};

const link = 'font-medium text-[var(--mm-accent)] underline underline-offset-2';

/** The iPhone app says the same in NumberSourcesView (Onboarding.swift). Keep the two in step. */
const targets: { heading: string; body: string; source: string; href: string }[] = [
  {
    heading: 'Calories you burn',
    body: 'With your age, height and weight, MacroMesh estimates resting energy with the Mifflin-St Jeor equation, then multiplies it by 1.375 to 1.9 for your activity level. Without them, or under 18, it uses 13 to 19 calories per pound.',
    source: 'Mifflin and others, 1990',
    href: 'https://pubmed.ncbi.nlm.nih.gov/2305711/',
  },
  {
    heading: 'Losing weight',
    body: 'Slow, steady loss of about 1 to 2 pounds a week is easier to keep off. MacroMesh never suggests fewer than 1,200 calories a day (1,600 for ages 13 to 17), and suggests no weight loss for teens or at a body mass index of 18.5 or less.',
    source: 'Centers for Disease Control and Prevention',
    href: 'https://www.cdc.gov/healthy-weight-growth/losing-weight/index.html',
  },
  {
    heading: 'Weekly updates',
    body: 'If you turn them on, MacroMesh compares the calories you logged with your weight trend, counting 3,500 calories for each pound. That figure is an approximation, and people differ.',
    source: 'Hall, 2008',
    href: 'https://pubmed.ncbi.nlm.nih.gov/17848938/',
  },
  {
    heading: 'Protein',
    body: 'Suggested targets are 0.75 to 0.9 grams per pound of body weight, for people who are active.',
    source: 'International Society of Sports Nutrition, 2017',
    href: 'https://pubmed.ncbi.nlm.nih.gov/28642676/',
  },
  {
    heading: 'Fat and carbs',
    body: 'Fat is 25% of your calories, within the 20 to 35% range for adults. Carbs are what is left.',
    source: 'National Academies',
    href: 'https://www.nationalacademies.org/read/27957',
  },
];

export default function SourcesPage() {
  return (
    <div className="app-page app-screen flex min-w-0 flex-col gap-7 py-6">
      <section className="min-w-0">
        <h1 className="mm-title">Where the numbers come from</h1>
        <p className="mt-3 leading-6 mm-secondary">
          Targets are estimates for general information, not medical advice. Talk to a doctor or dietitian before you make medical decisions.
        </p>
      </section>
      {targets.map(({ heading, body, source, href }) => (
        <section key={heading} className="app-section min-w-0">
          <h2 className="mm-headline">{heading}</h2>
          <p className="mt-2 leading-6 mm-secondary">{body}</p>
          <p className="mt-1"><a className={`${link} inline-flex min-h-11 items-center`} href={href}>{source}</a></p>
        </section>
      ))}
      <section className="app-section min-w-0">
        <h2 className="mm-headline">Food databases</h2>
        <p className="mt-2 leading-6 mm-secondary">
          Calories for foods come from these databases, restaurants’ published nutrition, or an estimate. Each food shows which one it is.
        </p>
        <ul className="mt-2">
          {foodDataCredits.map((credit) => (
            <li key={credit.href}>
              <a className={`${link} inline-flex min-h-11 items-center`} href={credit.href}>{credit.text}</a>
              {credit.licence ? (
                <span className="block leading-6 mm-secondary">
                  Data from Open Food Facts contributors, under the{' '}
                  <a className={link} href={credit.licence}>Open Database License</a>.
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
      <p className="mm-secondary">
        See a mistake? Email <a className={link} href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> or visit{' '}
        <Link className={link} href={SUPPORT_PATH}>Support</Link>.
      </p>
    </div>
  );
}
