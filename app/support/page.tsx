import type { Metadata } from 'next';
import Link from 'next/link';

import { PRIVACY_POLICY_PATH, SUPPORT_EMAIL, TERMS_PATH } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'Support · MacroMesh',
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
    answer: 'Sign in with Apple, then open Profile in the iOS app and choose Export account data in the Account section.',
  },
  {
    question: 'How do I delete my account?',
    answer:
      'In the iOS app, open Profile and choose Delete account data if signed in or Delete my data if using a guest session. If you cannot access that session, email us for help.',
  },
  {
    question: 'Do I need an account?',
    answer: 'No. Guest mode works without signing in. Sign in with Apple is optional and keeps your data with your account.',
  },
];

export default function SupportPage() {
  return (
    <div className="app-page app-screen-wide flex min-w-0 flex-col gap-6 py-6">
      <section className="app-card min-w-0 rounded-[32px] p-6">
        <p className="app-section-label">Support</p>
        <h1 className="mt-2 text-3xl font-semibold text-slate-950">How can we help?</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-600">
          Email{' '}
          <a className="font-medium text-teal-700 hover:text-teal-600" href={`mailto:${SUPPORT_EMAIL}`}>
            {SUPPORT_EMAIL}
          </a>{' '}
          with what happened and, if you can, the app version from Profile. We usually reply within two business days.
        </p>
      </section>
      {faqs.map((faq) => (
        <section key={faq.question} className="app-card min-w-0 rounded-[32px] p-6">
          <h2 className="text-lg font-semibold text-slate-950">{faq.question}</h2>
          <p className="mt-3 text-sm leading-6 text-slate-700">{faq.answer}</p>
        </section>
      ))}
      <p className="text-sm text-slate-600">
        Read the{' '}
        <Link className="font-medium text-teal-700 hover:text-teal-600" href={PRIVACY_POLICY_PATH}>
          privacy policy
        </Link>
        {' '}and <Link className="font-medium underline" href={TERMS_PATH}>Terms of Service</Link>.
      </p>
    </div>
  );
}
