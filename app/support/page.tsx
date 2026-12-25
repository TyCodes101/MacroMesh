import type { Metadata } from 'next';
import Link from 'next/link';

import { PRIVACY_POLICY_PATH, SOURCES_PATH, SUPPORT_EMAIL } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'Support, MacroMesh',
  description: 'Get help with MacroMesh meal logging, your account, data export, or deletion.',
};

const faqs = [
  {
    question: 'A calorie or macro estimate looks wrong',
    answer:
      'Open the meal, adjust the portion or pick a different match, and save. Estimates come from nutrition databases first and AI only as a fallback, so the source label tells you how much to trust a number.',
  },
  {
    question: 'How do I export my data?',
    answer: 'Open Profile and choose Export my data on the website or Export account data in the iPhone app. It works for guests too.',
  },
  {
    question: 'How do I delete my account?',
    answer:
      'As a guest, open Profile on the website or in the iPhone app, choose Delete my data and confirm. If you signed in with Apple, open Profile in the iPhone app and choose Delete account. If you can’t open your profile, email us for help.',
  },
  {
    question: 'Do I need an account?',
    answer: 'No. Guest mode works without signing in. Sign in with Apple is optional and keeps your data with your account.',
  },
];

export default function SupportPage() {
  return (
    <div className="app-page app-screen flex min-w-0 flex-col gap-7 py-6">
      <section className="min-w-0">
        <h1 className="mm-title">Support</h1>
        <p className="mt-3 leading-6 mm-secondary">
          Email{' '}
          <a className="font-medium text-[var(--mm-accent)] underline underline-offset-2" href={`mailto:${SUPPORT_EMAIL}`}>
            {SUPPORT_EMAIL}
          </a>{' '}
          with what happened and, if you can, the app version from Profile. We usually reply within two business days.
        </p>
      </section>
      {faqs.map((faq) => (
        <section key={faq.question} className="app-section min-w-0">
          <h2 className="mm-headline">{faq.question}</h2>
          <p className="mt-2 leading-6 mm-secondary">{faq.answer}</p>
        </section>
      ))}
      <p className="mm-secondary">
        <Link className="font-medium text-[var(--mm-accent)] underline underline-offset-2" href={PRIVACY_POLICY_PATH}>
          Privacy Policy
        </Link>
      </p>
      <p className="mm-secondary">
        <Link className="font-medium text-[var(--mm-accent)] underline underline-offset-2" href={SOURCES_PATH}>
          Where the numbers come from
        </Link>
      </p>
    </div>
  );
}
