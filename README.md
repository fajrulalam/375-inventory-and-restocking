This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Customer Analytics profiles

Profile breakdowns use the existing POS admin permissions. Set
`CUSTOMER_ANALYTICS_AFFILIATIONS=true` to include verified enrollment years
from EduUnipdu and work units from Internal BAK. The server needs read access
to those Firestore databases through Application Default Credentials, or
through a server-only `CUSTOMER_ANALYTICS_GOOGLE_CREDENTIALS` JSON credential.
Testing mode reads only testing member profiles.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Gaji Mingguan

Publish the payroll Firestore rules from the sibling 375POS repository before releasing the dashboard. In the shared Firebase project, create a document at `PayrollOwners/{uid}` with `enabled: true` for each approved business owner's dedicated Firebase Authentication account. Change `enabled` to `false` to revoke payroll access. Both payroll data modes use this owner list.

The production workflow starts with the 30 November 2026 workweek, due on 7 December. Use testing mode with synthetic attendance and POS sales when verifying a payout. The paid week stores individual details, and the Cashflow expense records the aggregate.
