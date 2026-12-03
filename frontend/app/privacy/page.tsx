import type { Metadata } from 'next';
import Link from 'next/link';
import Navbar from '../components/Navbar';

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "How BaselineKits collects, uses, and protects your information.",
  alternates: { canonical: "/privacy" },
};

const sections = [
  {
    title: '1. Who we are',
    body: 'BaselineKits is a DBA of Harrington Innovations LLC. We operate the website and related services used to help customers evaluate, order, and manage preparedness kits and related products. This Privacy Policy explains how we collect, use, disclose, and protect information when you visit our site, create an account, contact us, or place an order.',
  },
  {
    title: '2. Information we collect',
    body: 'Depending on how you use the site, we may collect your name, email address, phone number, billing and shipping addresses, order history, product selections, quiz responses, support messages, and account information. We also store login and cart-related data in your browser and in our own application systems as needed to provide the service. When you interact with address autocomplete, the address text and selected address details may be sent to Google to complete address entry. When you contact us or place an order, we may collect the content of your message and any information needed to respond to you.',
  },
  {
    title: '3. How we use information',
    body: 'We use personal information to create and maintain accounts, process and fulfill orders, communicate about order status, respond to customer support requests, maintain security, prevent fraud, operate the website, improve the customer experience, comply with legal obligations, and provide product or sizing-related notices. We may also use information to maintain records of orders, support account access, and maintain the integrity of the service. Authorized administrators may review account details and order summaries to support customers and operate the business. We may use order records to produce aggregate business reports, but we do not connect those records to optional browsing analytics.',
  },
  {
    title: '4. Service providers and disclosures',
    body: 'We rely on third-party service providers to operate parts of the business, including payment processing with Stripe, transactional email delivery with Resend, web hosting with Vercel, data storage with Supabase, and location assistance through Google address services. If optional AI guidance is made available and you choose to use it, the current quiz question, answer choices, and messages you provide to the guide may be sent to OpenAI to generate assistance. OpenAI processes information according to its own privacy practices. Do not include names, contact details, medical information, or other sensitive personal information in messages to the guide. You can use the standard quiz without AI guidance. We may also disclose information when required by law, court order, or legal process, or when necessary to protect the rights, safety, or property of BaselineKits, our customers, or others.',
  },
  {
    title: '5. Cookies, analytics, and local storage',
    body: 'Essential browser storage supports account access, cart activity, and site preferences. Optional analytics are off unless you affirmatively choose “Allow analytics” in the site’s privacy choices. If you decline, we do not load Vercel Analytics or send our optional analytics events, and the core site remains available. When enabled, Vercel Analytics records page views on public pages. Our first-party analytics records general page views and broad activity such as product or kit views, quiz step numbers, generic cart actions, checkout starts, and completed purchases. First-party events use random visitor and session identifiers that are not joined to account or order records; the visitor identifier is refreshed at least every 90 days. We do not send names, email addresses, account IDs, addresses, cart item contents, quiz answers, or search text to analytics. First-party event records are automatically deleted after 90 days. Separate aggregate order reports are generated from order records and are not linked to browsing events. Vercel processes analytics data under its own privacy and retention practices. You can change or withdraw your choice at any time using the “Privacy choices” control on the site; withdrawal stops future optional analytics collection but does not erase previously collected records before their scheduled deletion.',
  },
  {
    title: '6. Email and marketing communications',
    body: 'Transactional email is used for account verification, password reset, order confirmations, and customer support-related communication. With your separate consent, we may also send optional product news, offers, and preparedness reminders, typically no more than once per quarter. These reminders may use your order history, product replenishment estimates configured by us, selected kit, and sizing details you provided to suggest items to review or a seasonal kit. Replenishment estimates are not based on a specific product batch or its printed expiration date; check the product packaging. Reminder links may contain a signed, expiring token that loads suggested available products into your cart and does not include your name or email address. We use Resend to deliver these emails. Each marketing communication includes an unsubscribe method, and you may opt out at any time. If you opt out, we stop optional marketing and preparedness reminders but may still send transactional messages needed to manage your account or order.',
  },
  {
    title: '7. Data retention, security, and your choices',
    body: 'We use reasonable administrative, technical, and physical safeguards designed to protect information, but no system is completely secure. We retain information for as long as necessary to fulfill the purposes described in this policy, comply with legal obligations, resolve disputes, and maintain business records. You may contact us at info@baselinekits.com to ask about your information, request correction of inaccurate information, or request that we delete personal information where allowed by law. Some information may need to be retained to complete a transaction, protect against fraud, or satisfy legal recordkeeping requirements.',
  },
  {
    title: '8. Children and sensitive personal information',
    body: 'The site is intended for individuals who are at least 18 years of age or who otherwise have the capacity to enter into a contract in their jurisdiction. We do not knowingly collect personal information from children under the age of 13 without parental consent where required by law. We also ask that you not provide sensitive personal information beyond what is needed to complete the transaction or support request.',
  },
  {
    title: '9. International use',
    body: 'Unless otherwise stated, the site is intended for use in the United States. If you access the site from outside the United States, you are responsible for complying with local laws and for understanding that your information may be transferred to and processed in the United States, where our service providers and systems are located.',
  },
  {
    title: '10. Updates and contact',
    body: 'This Privacy Policy may be updated from time to time to reflect changes in our practices, services, or legal requirements. The effective date at the top of this policy indicates the most recent revision. Continued use of the site after an update becomes effective means you accept the updated policy. If you have questions or would like to exercise your rights, contact us at info@baselinekits.com.',
  },
];

export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-stone-950 text-white">
      <Navbar />
      <article className="max-w-3xl mx-auto px-6 py-16">
        <h1 className="text-3xl font-extrabold uppercase tracking-wide">Privacy Policy</h1>
        <p className="mt-2 text-sm text-stone-500">Effective November 30, 2026.</p>
        <p className="mt-6 text-stone-300 leading-relaxed">
          This Privacy Policy explains how BaselineKits, a DBA of Harrington Innovations LLC, collects, uses, stores, and protects personal information when you use our website, create an account, place an order, or contact us. Optional anonymous site analytics require your separate affirmative choice.
        </p>
        <div className="mt-8 space-y-7">
          {sections.map(section => (
            <section key={section.title}>
              <h2 className="text-lg font-bold text-orange-400">{section.title}</h2>
              <p className="mt-2 text-stone-300 leading-relaxed">{section.body}</p>
            </section>
          ))}
        </div>
        <Link href="/terms" className="mt-10 inline-block text-orange-400 underline">Read the Terms of Use</Link>
      </article>
    </main>
  );
}
