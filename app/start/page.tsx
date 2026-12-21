import type { Metadata } from 'next';
import { Archivo } from 'next/font/google';
import Image from 'next/image';
import Link from 'next/link';

import { CONSUMER_HEALTH_DATA_PATH, PRIVACY_POLICY_PATH, SUPPORT_PATH, TERMS_PATH } from '@/lib/legal';
import { sampleMeal } from '@/lib/sample-meal';
import { appStoreUrl, siteOrigin } from '@/lib/site';

import styles from './start.module.css';

const archivo = Archivo({ subsets: ['latin'], display: 'swap' });

const title = 'MacroMesh: see where every calorie came from';
const description = 'Type what you ate. MacroMesh lists each food with its calories and the source of the number, and tells you when it is an estimate.';

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: `${siteOrigin}/start` },
  openGraph: { title, description, url: `${siteOrigin}/start`, siteName: 'MacroMesh', type: 'website' },
};

const labels = [
  { name: 'Verified', meaning: 'From the restaurant’s own nutrition facts, a scanned product or a label you entered.' },
  { name: 'Matched', meaning: 'Found in a food database such as USDA FoodData Central.' },
  { name: 'Estimated', meaning: 'A best guess at the food or the portion. Change it if you know better.' },
  { name: 'Needs Review', meaning: 'Not sure enough. Check this one before you save.' },
] as const;

function CallToAction() {
  return appStoreUrl
    ? <a className={styles.cta} href={appStoreUrl}>Get the iPhone app</a>
    : <Link className={styles.cta} href="/logger" prefetch={false}>Log a meal free</Link>;
}

function TypedMeal() {
  const parts = [];
  let rest: string = sampleMeal.message;
  for (const item of sampleMeal.items) {
    const at = rest.indexOf(item.phrase);
    parts.push(rest.slice(0, at), <span key={item.phrase} data-label={item.label}>{item.phrase}</span>);
    rest = rest.slice(at + item.phrase.length);
  }
  return <p className={styles.typed}>{parts}{rest}</p>;
}

function MealFacts() {
  const { items, totals } = sampleMeal;
  return (
    <figure className={styles.proof}>
      <TypedMeal />
      <div className={styles.facts}>
        <h2>Meal Facts</h2>
        <p className={styles.count}>{items.length} foods</p>
        <p className={styles.calories}><span>Calories</span> <strong>{totals.calories}</strong></p>
        <ul>
          {items.map((item) => (
            <li key={item.name}>
              <p className={styles.food}><b>{item.name}</b> <span>{item.calories}</span></p>
              <p className={styles.source}><span data-label={item.label}>{item.label}</span> {item.source}, {item.portion}</p>
            </li>
          ))}
        </ul>
        <dl className={styles.macros}>
          <div><dt>Protein</dt><dd>{totals.protein}g</dd></div>
          <div><dt>Carbs</dt><dd>{totals.carbs}g</dd></div>
          <div><dt>Fat</dt><dd>{totals.fat}g</dd></div>
        </dl>
      </div>
      <figcaption>What MacroMesh returns for that sentence. The apple is an estimate because no size was given.</figcaption>
    </figure>
  );
}

export default function StartPage() {
  return (
    <div className={`${archivo.className} ${styles.page}`}>
      <header className={styles.header}>
        <Image src="/macromesh.svg" alt="" width={32} height={32} />
        <span>MacroMesh</span>
      </header>

      <section className={styles.hero}>
        <div className={styles.pitch}>
          <h1>See where every calorie came from.</h1>
          <p>Type what you ate. MacroMesh lists each food with its calories and the source of the number, and tells you when it’s guessing.</p>
          <CallToAction />
          <p className={styles.note}>
            {appStoreUrl ? 'Free. No account needed.' : 'Works in your browser with no account. The iPhone app is coming to the App Store.'}
          </p>
        </div>
        <MealFacts />
      </section>

      <section className={styles.block}>
        <h2>Four labels, so you know what to trust</h2>
        <dl className={styles.labels}>
          {labels.map(({ name, meaning }) => (
            <div key={name}><dt data-label={name}>{name}</dt><dd>{meaning}</dd></div>
          ))}
        </dl>
      </section>

      <section className={styles.block}>
        <h2>Barcode scanning is free here</h2>
        <div className={styles.prose}>
          <p>
            MyFitnessPal’s{' '}
            <a href="https://support.myfitnesspal.com/hc/en-us/articles/34889191368077-What-s-the-difference-between-Free-Premium-and-Premium">free plan</a>
            {' '}leaves out the barcode scanner. Premium is{' '}
            <a href="https://apps.apple.com/us/app/myfitnesspal-calorie-counter/id341232718">$79.99 a year</a>
            {' '}in the US App Store, checked December 2026.
          </p>
          <p>MacroMesh’s iPhone app scans barcodes and nutrition labels with the camera at no charge. On the web, type the number under the barcode.</p>
        </div>
      </section>

      <section className={styles.block}>
        <h2>It costs nothing today</h2>
        <div className={styles.prose}>
          <p>Everything in MacroMesh is free right now. There are no ads, no card to enter and no trial that turns into a bill.</p>
          <p>You review each meal before it saves. Calories are estimates, not medical advice.</p>
          <CallToAction />
        </div>
      </section>

      <footer className={styles.footer}>
        <nav aria-label="Legal and help">
          <Link href={PRIVACY_POLICY_PATH}>Privacy</Link>
          <Link href={TERMS_PATH}>Terms</Link>
          <Link href={CONSUMER_HEALTH_DATA_PATH}>Consumer health data</Link>
          <Link href={SUPPORT_PATH}>Support</Link>
        </nav>
        <p>MacroMesh is not affiliated with Chick-fil-A or MyFitnessPal.</p>
      </footer>
    </div>
  );
}
