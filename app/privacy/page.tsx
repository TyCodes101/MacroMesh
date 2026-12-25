import type { Metadata } from 'next';
import Link from 'next/link';

import { OPERATOR, POLICY_LAST_UPDATED, SUPPORT_EMAIL, SUPPORT_PATH, TERMS_PATH } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'Privacy Policy, MacroMesh',
  description: 'What MacroMesh collects, why, who processes it, and how to export or delete your data.',
};

const sections: { id?: string; heading: string; body: React.ReactNode }[] = [
  {
    id: 'data-collection',
    heading: 'What we collect and why',
    body: (
      <ul className="list-disc space-y-2 pl-5">
        <li>
          <strong>Before you save:</strong> when you send a chat, search or scan, we process the request to find a
          match. This can include recent messages, a draft meal, your corrections, favorite and recent meal titles,
          nutrition preferences and goals. A request can reach our servers and providers even if you discard the draft.
          Saving adds the meal to your log.
        </li>
        <li>
          <strong>Meal logs you save:</strong> the text you type to describe a meal, the foods, portions, calories and
          macros you confirm, notes, sources and when you logged them. We use these to calculate totals, show trends,
          suggest repeat meals and remember corrections. Favorites and custom foods help you reuse entries.
        </li>
        <li>
          <strong>Profile and goals you enter:</strong> your display name, calorie and protein goals, and optionally
          age, height, weight, activity level, and weight entries. We use these to personalize targets and track
          progress. The sex you select during iPhone setup is used on your device to estimate energy needs.
          Weekly check-ins can store weight trends, estimated maintenance calories and target changes.
        </li>
        <li>
          <strong>Apple Health (optional, off until you connect it):</strong> if you connect Apple Health, MacroMesh
          reads your weight and body fat (including from smart scales that sync to Apple Health) and stores those
          weigh-ins with your account so your calorie targets can adjust as your weight changes. It also reads your
          average active energy during a weekly check-in to refine the estimate; that average is used for the
          calculation and not stored. If you allow it, MacroMesh writes the daily calories you log back to Apple Health
          as dietary energy. Health data is never used for advertising or marketing, never sold, and never shared with
          third parties except the hosting and database processors listed below that run the service. You can stop
          syncing in Profile and remove access anytime in the Health app; deleting your account removes imported
          weigh-ins.
        </li>
        <li>
          <strong>Account details:</strong> if you choose Sign in with Apple, we receive a stable Apple user identifier
          and, if you share it, your email address (which may be an Apple private relay address). Guest mode uses a
          session identifier stored in a cookie or on your device instead. Guest records can be stored on our servers.
        </li>
        <li>
          <strong>Browser storage:</strong> a guest cookie can last one year after your last visit. Browser storage can keep preferences,
          quick lists and assistant memory across visits. Clearing site data removes local copies and may prevent
          access to a guest session. Delete guest records first if you want them removed from the server.
        </li>
        <li>
          <strong>Barcodes and photos:</strong> barcode numbers you scan are looked up to find the product. Photos you
          pick for label review stay on your device and are not uploaded.
        </li>
        <li>
          <strong>Service logs:</strong> we record actions such as saving a meal and related technical errors to keep
          the app working. Some records include the account or guest identifier. Our hosting and security systems
          can process IP addresses and request metadata to deliver the service and limit abuse.
        </li>
        <li>
          <strong>Diagnostics:</strong> we use limited error and connection reports to keep MacroMesh working.
          iPhone diagnostics are off by default in Profile, under Privacy &amp; About. If enabled, reports include
          app and OS versions, device model, crash stack frames and connection error categories.
          We remove message text, requests and user details from native Sentry crash events.
        </li>
      </ul>
    ),
  },
  {
    heading: 'What we do not collect',
    body: (
      <p>
        No advertising identifiers, no cross-app tracking, no location, no contacts, and no third-party analytics or ad
        SDKs. We do not sell or share your data for advertising. Because we do not track you across other sites or apps,
        browser Do Not Track and Global Privacy Control signals do not change how MacroMesh works; we treat them as a
        request not to sell or share your data, which we already do not do.
      </p>
    ),
  },
  {
    heading: 'How we use it',
    body: (
      <p>
        We use account and meal data to turn your descriptions into nutrition estimates, save and show your history and
        progress, and keep your account working across sessions. Your data is not used to train AI models by us.
      </p>
    ),
  },
  {
    heading: 'Usage statistics',
    body: (
      <div className="space-y-3">
        <p>
          On iPhone, usage statistics are off unless you turn on Share usage stats in Profile, under Privacy &amp; About. (Earlier test builds had them on by default.) When they are on, MacroMesh measures app opens, setup progress, AI consent choices, meal reviews and saves, save failures,
          corrections, reminder use, sign-in and deletion, and rating prompts. Events include a random install ID,
          app version, build, event time, and coarse categories such as input method or a count range. App opens
          and meal saves also include your calendar date to measure return visits.
        </p>
        <p>
          Usage records are independent of your account. They contain no meal text, food names, nutrition values,
          name, email, account ID, IP address, or advertising ID. The install ID links events from the same installation.
          We use them to find problems and improve the app. Our cleanup process targets records older than 400 days
          when new events arrive. Turn off Share usage stats to stop sharing
          and clear queued events. Previously received events expire separately from account records.
        </p>
      </div>
    ),
  },
  {
    heading: 'Service providers',
    body: (
      <ul className="list-disc space-y-2 pl-5">
        <li>
          <strong>OpenAI</strong> can process meal descriptions, recent messages, meal details, recent and favorite meals,
          preferences, the calories and protein you have left today, and food search terms to identify foods, estimate portions and answer questions. Web chat can send this context
          when you submit a message. If you use Restaurant mode,
          the menu photo you take or pick is processed the same way to read the dishes. MacroMesh does not save the photo.
          On iOS, MacroMesh asks for permission before using AI logging. You can turn it off in Profile, under AI
          logging, and continue to use food search, barcodes, nutrition labels, and Quick Add. On the web, MacroMesh asks
          the first time you send a meal to the AI and remembers your choice in that browser. You can change it under
          Profile, AI logging. OpenAI does not use this data to train its models and keeps it for up to 30 days
          to detect abuse, unless the law requires longer. MacroMesh does not add your name, email, weight or Apple
          Health data to what it sends OpenAI, but anything you type yourself is sent as written.
        </li>
        <li>
          <strong>Nutrition databases</strong> (USDA FoodData Central, FatSecret, Open Food Facts, UPC Database, and
          CalorieAPI) receive food search terms or barcode numbers only.
        </li>
        <li>
          <strong>Vercel</strong> handles app requests and runtime logs. <strong>Neon</strong> stores account, guest,
          profile, and food logging data. Both host this service in the United States.
        </li>
        <li>
          <strong>Apple</strong> handles Sign in with Apple if you use it.
        </li>
        <li>
          <strong>Sentry</strong> processes error reports when monitoring is enabled.
        </li>
      </ul>
    ),
  },
  {
    heading: 'Export and deletion',
    body: (
      <p>
        Open Profile and choose Export my data on the website or Export account data in the iPhone app to get a copy of your data, as a guest or signed in. If you use Sign in with Apple, you can also permanently delete your account in the iPhone app. Deleting your account
        removes your meals, profile, weight entries, and sign-in links from our database. We attempt to revoke the Apple
        sign-in token when one is available. Guests can open Profile and choose Delete my
        data to remove the data tied to their session. Anyone can email us for help exporting or deleting their data.
      </p>
    ),
  },
  {
    heading: 'Your privacy rights',
    body: (
      <div className="space-y-3">
        <p>
          Wherever you live, you can ask us to confirm what personal data we hold about you, give you a copy, correct it,
          delete it, or stop processing it for a feature you no longer want. Most of this you can do yourself in Profile;
          otherwise email us. We may need to confirm the request comes from the account holder. We answer within 45 days,
          or tell you if we need more time where the law allows it. We will not treat you differently for using these rights.
        </p>
        <p>
          We do not sell personal data, share it for cross-context behavioral advertising, or use it for profiling that
          produces legal or similarly significant effects. If we decline a request, you can appeal by replying to our
          answer with the word “appeal”. If you are still unhappy, you can contact your state attorney general or data
          protection authority.
        </p>
      </div>
    ),
  },
  {
    id: 'consumer-health-data',
    heading: 'Consumer health data',
    body: (
      <div className="space-y-3">
        <p>
          Some laws, including Washington’s My Health My Data Act and Nevada’s similar law, treat information about
          your diet, body and wellness as consumer health data. This section explains how MacroMesh handles it.
        </p>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>What we collect:</strong> meals, foods, calories and macros you log; calorie and protein goals; age,
            height, weight, activity level and goal weight if you enter them; weight and body fat imported from Apple
            Health if you connect it; and figures we calculate from these, such as estimated maintenance calories and
            target changes. The sex you select on iPhone stays on your device.
          </li>
          <li>
            <strong>Where it comes from:</strong> you, Apple Health when you connect it, and our own calculations.
          </li>
          <li>
            <strong>Why:</strong> only to provide the features you ask for: estimating nutrition, saving your log,
            showing progress and adjusting targets. We do not use it for advertising and do not sell it.
          </li>
          <li>
            <strong>Who receives it:</strong> only the service providers listed above that run MacroMesh on our behalf
            (OpenAI for AI logging if you use it, Vercel, Neon, and Sentry for error reports without message text).
            We do not share it with other third parties or affiliates.
          </li>
          <li>
            <strong>Your choices:</strong> Apple Health and iPhone AI logging stay off until you turn them on. You
            can withdraw consent, export or delete your data, and ask which providers received it, as described above.
            Email us to use these rights.
          </li>
        </ul>
      </div>
    ),
  },
  {
    heading: 'Security',
    body: (
      <p>
        We protect data in transit with HTTPS, store sign-in tokens only as one-way hashes, check every request against
        the account that owns the record, and limit request rates. No system is perfectly secure. If your health or
        personal data is accessed or shared without your permission, we will tell you without unreasonable delay and
        within 60 days, explain what happened and what you can do, and notify the Federal Trade Commission and other
        authorities as the law requires.
      </p>
    ),
  },
  {
    heading: 'Retention',
    body: (
      <p>
        We keep account and guest records to provide your history until you delete them or request removal.
        For supported chat sessions, we keep draft food entries, portions, source details, item notes and the
        open question so you can correct a meal. Drafts expire 24 hours after the last update. Saving or discarding
        clears the active draft when the request succeeds. Expired records can remain until your next draft request
        or account deletion. We use saved corrections to recognize your usual foods.
        If you submit a food accuracy report, we store the reason, the food or source details needed to investigate
        and any note you choose to send. A report from a saved meal may include a snapshot of that item’s portion,
        nutrition and how it was matched. Reports are used by the operator to review and improve food accuracy.
        Saved-meal reports are stored separately from the meal record. Contact us to request removal of a report.
        Removing the app or resetting meal history does not delete your account. Copies in backups and technical
        logs may remain until they expire. Records already written to Apple Health are managed separately in Health.
        Contact us to request access, correction or deletion. We may need to verify your request.
      </p>
    ),
  },
  {
    heading: 'Children and teens',
    body: (
      <p>
        MacroMesh is for ages 13 and up. Setup refuses a younger age, and we do not knowingly collect data from children
        under 13. If you believe a child under 13 has used MacroMesh, email us and we will delete the data. For ages
        13 to 17, the iPhone app offers maintenance targets only.
      </p>
    ),
  },
  {
    heading: 'Where data is processed',
    body: (
      <p>
        MacroMesh and its providers process data in the United States. If you use MacroMesh from another country, your
        data is transferred to and handled in the United States under this policy.
      </p>
    ),
  },
  {
    heading: 'Not medical advice',
    body: (
      <p>
        Nutrition values are estimates from databases and AI and may be wrong. MacroMesh is not a medical device and does
        not give medical advice.
      </p>
    ),
  },
  {
    heading: 'Changes and contact',
    body: (
      <p>
        If this policy changes, we will update the date above. Questions or requests:{' '}
        <a className="font-medium text-[var(--mm-accent)] underline underline-offset-2" href={`mailto:${SUPPORT_EMAIL}`}>
          {SUPPORT_EMAIL}
        </a>{' '}
        or the{' '}
        <Link className="font-medium text-[var(--mm-accent)] underline underline-offset-2" href={SUPPORT_PATH}>
          support page
        </Link>
        .
      </p>
    ),
  },
];

export default function PrivacyPage() {
  return (
    <div className="app-page app-screen-wide flex min-w-0 flex-col gap-7 py-6">
      <section className="app-section min-w-0">
        <h1 className="mt-2 text-3xl font-semibold text-slate-950">MacroMesh Privacy Policy</h1>
        <p className="mt-3 text-sm text-slate-600">Last updated {POLICY_LAST_UPDATED}</p>
        <p className="mt-3 text-sm text-slate-700">MacroMesh is operated by {OPERATOR}.</p>
        <Link className="mt-3 inline-block text-sm font-medium underline" href={TERMS_PATH}>Terms of Service</Link>
      </section>
      {sections.map((section) => (
        <section id={section.id} key={section.heading} className="app-section min-w-0">
          <h2 className="text-lg font-semibold text-slate-950">{section.heading}</h2>
          <div className="mt-3 text-sm leading-6 text-slate-700">{section.body}</div>
        </section>
      ))}
    </div>
  );
}
