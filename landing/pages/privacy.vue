<script setup lang="ts">
defineI18nRoute(false);

const config = useRuntimeConfig();
const siteUrl = ((config.public.canonicalSiteUrl as string) || 'https://agentteams.live').replace(
  /\/+$/,
  '',
);
const canonicalUrl = `${siteUrl}/privacy`;
const title = 'Shared sign-in privacy | Agent Teams AI';
const description =
  'How Agent Teams AI shared sign-in is being prepared to handle Google and GitHub account information and connected product accounts.';

useSeoMeta({
  title,
  description,
  ogTitle: title,
  ogDescription: description,
  ogSiteName: 'Agent Teams AI',
  ogUrl: canonicalUrl,
  twitterTitle: title,
  twitterDescription: description,
});

useHead({
  htmlAttrs: { lang: 'en', dir: 'ltr' },
  link: [{ rel: 'canonical', href: canonicalUrl }],
});
</script>

<template>
  <v-container class="privacy-page">
    <article aria-labelledby="privacy-title">
      <header>
        <p class="text-overline">Agent Teams AI</p>
        <h1 id="privacy-title">Shared sign-in privacy</h1>
        <p>
          Shared sign-in for GetTok and ReviewRouter is in prelaunch preparation. Production
          qualification is incomplete. Each product's shared sign-in becomes available when its
          integration is enabled.
        </p>
        <p>
          Planned hosting is provided by Hetzner, with Resend for verification email. Keycloak is
          the authentication software hosted there.
        </p>
      </header>

      <section aria-labelledby="privacy-google">
        <h2 id="privacy-google">Information from sign-in providers</h2>
        <p>
          When you choose Google sign-in, Google authenticates you and sends our authentication
          service your Google account identifier, email address and its verification information,
          and basic profile information such as your name. This information establishes your sign-in
          identity and account connection. You enter your Google password with Google.
        </p>
        <p>
          The sign-in integration requests the basic <code>openid</code>, <code>email</code>, and
          <code>profile</code> permissions. These permissions do not grant access to your Gmail
          messages, Drive files, Calendar, or contacts.
        </p>
        <p>
          GitHub sign-in is also being prepared. Its shared app requests your account identifier,
          profile and email addresses. It retains read-only permissions for actions, checks,
          repository metadata, pull requests and commit statuses for the desktop PR monitor.
          Repository content and write-capable review integrations require separate connections and
          permissions.
        </p>
      </section>

      <section aria-labelledby="privacy-accounts">
        <h2 id="privacy-accounts">Account and session information</h2>
        <p>
          The authentication service handles the Google account information. The shared account
          service keeps an internal account identifier, the connection to the authentication
          service, connected products, account status, authentication times, session identifiers,
          and security-event records. It also keeps delivery and coordination records for account
          status changes and account closure. These records connect sign-in to the right account and
          help enforce access decisions across participating products.
        </p>
        <p>
          Each connected product keeps its own local account and session records. GetTok
          registration can use your verified email address and a username supplied by the
          authentication service, or a generated username. ReviewRouter's linked local account and
          session apply when its shared sign-in integration is enabled.
        </p>
        <p>
          The authentication service and participating products use cookies to maintain sign-in
          sessions. Signing out of one product does not necessarily sign you out of the
          authentication service or every connected product.
        </p>
      </section>

      <section aria-labelledby="privacy-closure">
        <h2 id="privacy-closure">Retention, account closure and deletion requests</h2>
        <p>
          Shared sign-in logs are planned to be kept for 14 days and backups for 30 days. You can
          request deletion through the contact below. Retained backup copies follow the planned
          backup retention period; closing an account or signing out does not erase those copies.
        </p>
        <p>
          Closing a shared account blocks new shared sign-ins and records closure work for connected
          products. That action does not itself delete the authentication profile or all product
          data. Signing out or reaching a session's expiry time also does not delete those records.
        </p>
        <p>
          For questions about your information, corrections, or removal requests, contact
          <a href="mailto:quantjumppro@gmail.com">quantjumppro@gmail.com</a>. Product data is
          handled through each product's own process. For ReviewRouter, see its
          <a href="https://reviewrouter.org/privacy">privacy policy</a>.
        </p>
      </section>

      <section aria-labelledby="privacy-website">
        <h2 id="privacy-website">Website analytics</h2>
        <p>
          The agentteams.live website uses Google Analytics to count visits and to see which pages,
          downloads and outbound links are used. Google Analytics sets cookies in your browser. You
          can block them in your browser settings or with the
          <a href="https://tools.google.com/dlpage/gaoptout">Google Analytics opt-out add-on</a>.
          The desktop application is not covered by this website analytics.
        </p>
      </section>

      <section aria-labelledby="privacy-desktop">
        <h2 id="privacy-desktop">The desktop application</h2>
        <p>
          You can download and use the Agent Teams desktop application without a shared account. Its
          local data and the information sent through your selected model provider are described in
          the
          <a href="https://docs.agentteams.live/reference/privacy-local-data"
            >desktop privacy and local data guide</a
          >.
        </p>
      </section>
    </article>
  </v-container>
</template>

<style scoped>
.privacy-page {
  max-width: 860px;
  padding: 128px 24px 180px;
  overflow-wrap: anywhere;
}

.privacy-page h1 {
  font-size: clamp(2rem, 5vw, 3rem);
  line-height: 1.15;
  margin-bottom: 24px;
}

.privacy-page h2 {
  font-size: 1.35rem;
  margin-bottom: 16px;
}

.privacy-page section {
  margin-top: 40px;
}

.privacy-page p {
  line-height: 1.75;
  margin-bottom: 16px;
}

.privacy-page a {
  color: rgb(var(--v-theme-primary));
  text-underline-offset: 3px;
}

.privacy-page code {
  font-family: var(--at-font-mono);
}

@media (max-width: 600px) {
  .privacy-page {
    padding: 112px 24px 80px;
  }
}
</style>
