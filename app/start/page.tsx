import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';

import { FoodIcon } from '@/components/food-icon';
import { CONSUMER_HEALTH_DATA_PATH, PRIVACY_POLICY_PATH, SOURCES_PATH, SUPPORT_PATH, TERMS_PATH } from '@/lib/legal';
import { sampleMeal } from '@/lib/sample-meal';
import { appStoreUrl, siteOrigin } from '@/lib/site';

import styles from './start.module.css';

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
        <ul>
          {items.map((item) => (
            <li key={item.name}>
              <FoodIcon name={item.name} />
              <p className={styles.food}>
                <b>{item.name}</b>
                <span className={styles.source}><span data-label={item.label}>{item.label}</span>, {item.source}, {item.portion}</span>
              </p>
              <span className={styles.count} data-label={item.label}>{item.label === 'Estimated' ? '~' : ''}{item.calories}</span>
            </li>
          ))}
        </ul>
        <p className={styles.calories}>{totals.calories.toLocaleString('en-US')} calories</p>
        <p className={styles.source}>{totals.protein} g protein, {totals.carbs} g carbs, {totals.fat} g fat</p>
      </div>
      <figcaption>What MacroMesh returns for that sentence. The apple is an estimate because no size was given.</figcaption>
    </figure>
  );
}

export default function StartPage() {
  return (
    <div className={styles.page}>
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
        <h2>What the four labels mean</h2>
        <dl className={styles.labels}>
          {labels.map(({ name, meaning }) => (
            <div key={name}><dt data-label={name}>{name}</dt><dd>{meaning}</dd></div>
          ))}
        </dl>
      </section>

      <section className={styles.block}>
        <h2>Barcode scanning is free</h2>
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
        <h2>MacroMesh is free</h2>
        <div className={styles.prose}>
          <p>No ads, no trial and no card to enter.</p>
          <p>Calories are estimates, not medical advice.</p>
          <CallToAction />
        </div>
      </section>

      <footer className={styles.footer}>
        <nav aria-label="Legal and help">
          <Link href={PRIVACY_POLICY_PATH}>Privacy</Link>
          <Link href={TERMS_PATH}>Terms</Link>
          <Link href={CONSUMER_HEALTH_DATA_PATH}>Consumer health data</Link>
          <Link href={SUPPORT_PATH}>Support</Link>
          <Link href={SOURCES_PATH}>Where the numbers come from</Link>
        </nav>
        <p><a href="https://platform.fatsecret.com">Powered by fatsecret Platform API</a></p>
        <p>MacroMesh is not affiliated with Chick-fil-A or MyFitnessPal.</p>
      </footer>
    </div>
  );
}
