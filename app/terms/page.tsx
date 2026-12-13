import type { Metadata } from 'next';
import Link from 'next/link';
import { OPERATOR, POLICY_LAST_UPDATED, PRIVACY_POLICY_PATH, SUPPORT_EMAIL } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'Terms of Service · MacroMesh',
  description: 'Terms for using MacroMesh, including your account, nutrition estimates, content and choices.',
};

const sections = [
  ['Who can use MacroMesh', 'By using MacroMesh, you agree to these terms. If you do not agree, please stop using the service. MacroMesh is for people aged 13 and older. If you are under the age of majority where you live, use it with a parent or guardian’s permission.'],
  ['Estimates and your decisions', 'MacroMesh helps you keep a food journal and track nutrition goals. Foods, servings, allergens, nutrition values and suggested targets can be incomplete or wrong. Review entries before saving. Check the original label or ask the restaurant about ingredients. Do not rely on MacroMesh for allergy safety, diagnosis, treatment or urgent decisions. Ask a qualified professional about medical or dietary needs.'],
  ['Your account and device', 'You can use a guest session or sign in with Apple where available. Keep your device and sign-in details secure. Clearing cookies or removing the app can cut off access to guest records. Export important records before switching devices or deleting data. Contact us if you suspect unauthorized access.'],
  ['Your entries and photos', 'You keep your rights to the content you submit. Only submit material you have permission to share. You allow us and our service providers to process that material to deliver the features you use, including matching foods, generating estimates, saving entries you confirm and showing your history. Avoid including other people’s private information.'],
  ['Using the service responsibly', 'Use MacroMesh lawfully. Do not access another person’s records without permission, bypass access controls, disrupt the service or submit harmful content. We may restrict access to address abuse or protect users. Contact us if you believe a restriction was a mistake.'],
  ['Availability and responsibility', 'We may change features and third-party integrations. We cannot guarantee uninterrupted access or accurate results. Nothing in these terms limits rights or remedies that applicable law gives you and that cannot be waived.'],
  ['Leaving or changing the service', 'You can stop using MacroMesh at any time. Uninstalling the app does not delete server records. See the privacy policy for export and deletion options. We will post revised terms here with a new date and provide additional notice or request consent when required.'],
] as const;

export default function TermsPage() {
  return (
    <article className="app-page mx-auto max-w-3xl px-5 py-8 text-sm leading-6 text-slate-700">
      <h1 className="text-3xl font-semibold text-slate-950">MacroMesh Terms of Service</h1>
      <p className="mt-3">Last updated {POLICY_LAST_UPDATED}</p>
      <p>MacroMesh is operated by {OPERATOR}.</p>
      {sections.map(([heading, body]) => (
        <section className="mt-7" key={heading}>
          <h2 className="mb-2 text-lg font-semibold text-slate-950">{heading}</h2>
          <p>{body}</p>
        </section>
      ))}
      <p className="mt-7">
        Read the <Link className="underline" href={PRIVACY_POLICY_PATH}>Privacy Policy</Link> or email{' '}
        <a className="underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> with questions.
      </p>
    </article>
  );
}
