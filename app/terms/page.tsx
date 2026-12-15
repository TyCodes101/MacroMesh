import type { Metadata } from 'next';
import Link from 'next/link';
import { OPERATOR, POLICY_LAST_UPDATED, PRIVACY_POLICY_PATH, SUPPORT_EMAIL } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'Terms of Service · MacroMesh',
  description: 'Terms for using MacroMesh, including your account, nutrition estimates, AI features, content and choices.',
};

const sections = [
  ['Agreeing to these terms', 'By using MacroMesh, you agree to these terms and to the Privacy Policy. If you do not agree, please stop using the service. MacroMesh is for people aged 13 and older. If you are under the age of majority where you live, use it with a parent or guardian’s permission. For ages 13 to 17, the iPhone app suggests maintenance targets rather than weight-loss targets. Any target you set yourself is your choice, and we encourage teens to talk with a parent, guardian or doctor before changing how they eat.'],
  ['Not medical advice', 'MacroMesh is a food journal and general wellness tool. It is not a medical device, and it does not diagnose, treat, cure or prevent any disease. Calorie and macro targets are general estimates based on the information you enter, not a personal nutrition plan. Talk to a doctor or registered dietitian before changing your diet, especially if you are pregnant or breastfeeding, have diabetes, kidney disease or another medical condition, take medication affected by food, or have a history of disordered eating. If you think you have a medical emergency, call your local emergency number.'],
  ['Estimates can be wrong', 'Foods, servings, calories, macros, allergens and suggested targets come from databases, restaurant information, labels you scan and AI estimates. Any of them can be incomplete or wrong. MacroMesh shows where each estimate came from and marks estimates it is less sure about, but you should review every entry before saving it. Check the package label or ask the restaurant about ingredients. Do not rely on MacroMesh for allergy safety, insulin dosing or any other decision where a wrong number could harm you.'],
  ['AI features', 'Conversational meal logging and menu reading use an AI service from a third-party provider. AI output can misread what you wrote, invent details or be wrong. You choose whether to use these features, and you can turn them off and still log meals with search, barcodes, labels and Quick Add. Do not enter information you do not want processed by that provider. You decide what to save, and you are responsible for the entries you confirm.'],
  ['Your account and device', 'You can use a guest session or sign in with Apple where available. Keep your device and sign-in details secure. Clearing cookies or removing the app can cut off access to guest records. Export important records before switching devices or deleting data. Contact us if you suspect unauthorized access.'],
  ['Your entries and photos', 'You keep your rights to the content you submit. Only submit material you have permission to share. You allow us and our service providers to process that material to deliver the features you use, including matching foods, generating estimates, saving entries you confirm and showing your history. If you report a wrong food, we may use an anonymized version of that report to improve food matching. Avoid including other people’s private information.'],
  ['Using the service responsibly', 'Use MacroMesh lawfully. Do not access another person’s records without permission, bypass access controls or usage limits, scrape or overload the service, reverse engineer it except where the law allows, or submit harmful content. We may limit, suspend or end access to address abuse, protect users or comply with the law. Contact us if you believe a restriction was a mistake.'],
  ['Our app and content', 'MacroMesh, its software, design and food database curation belong to us or our licensors. We give you a personal, non-transferable, revocable license to use the app for your own non-commercial nutrition tracking under these terms. Third-party food data stays subject to its providers’ terms.'],
  ['Price', 'MacroMesh is free today. If we add paid features, we will show the price and terms before you pay, and paid features bought in the iOS app are billed by Apple.'],
  ['No warranty', 'To the fullest extent the law allows, MacroMesh is provided “as is” and “as available”, without warranties of any kind, express or implied, including warranties of accuracy, merchantability, fitness for a particular purpose and non-infringement. We do not promise that the service will be uninterrupted, error-free or secure, or that any nutrition value is correct.'],
  ['Limits on liability', 'To the fullest extent the law allows, we are not liable for indirect, incidental, special, consequential or punitive damages, or for lost data, profits or goodwill, arising from your use of MacroMesh or reliance on its estimates. Our total liability for any claim about the service is limited to the greater of the amount you paid us in the 12 months before the claim or 50 US dollars. Some places do not allow these limits, so they apply to you only as far as your local law permits.'],
  ['Your responsibility', 'If you break these terms or the law while using MacroMesh, and that leads to a claim against us by someone else, you agree to cover the reasonable costs of that claim, as far as your local law permits.'],
  ['Apple', 'If you downloaded MacroMesh from the App Store, these terms are between you and us, not Apple. Apple is not responsible for the app or its content, has no obligation to provide maintenance or support, and is not responsible for claims about the app, including product liability, legal or regulatory compliance, consumer protection or intellectual property claims. If the app fails to meet an applicable warranty, you may notify Apple, which may refund the purchase price, if any; Apple has no other warranty obligation. You confirm you are not located in a country subject to a US government embargo and are not on a US government list of prohibited or restricted parties. Apple and its subsidiaries are third-party beneficiaries of these terms and may enforce them against you. Your use must also follow the App Store terms.'],
  ['Disputes', 'Before filing a claim, email us a short description of the problem and what you want, and give us 30 days to try to resolve it informally. Either of us may still bring an individual claim in small claims court. These terms are governed by the laws of the State of Ohio and the United States, without regard to conflict-of-law rules. Any court case will be brought in the state or federal courts located in Ohio, unless your local consumer law gives you the right to bring it where you live. If any part of these terms cannot be enforced, the rest stays in effect.'],
  ['Leaving or changing the service', 'You can stop using MacroMesh at any time. Uninstalling the app does not delete server records. See the privacy policy for export and deletion options. We may change or stop features. We will post revised terms here with a new date and provide additional notice or request consent when required. Continuing to use MacroMesh after a change means you accept the revised terms.'],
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
