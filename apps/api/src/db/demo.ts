/** Local demo accounts. They are only created and shown when DEMO_MODE=true. */
const password = process.env.DEMO_PASSWORD ?? "fixmyjilla-demo-2026";

export const demoAccounts = [
  { label: "Citizen", email: "citizen@demo.fixmyjilla.test", password },
  { label: "Volunteer", email: "volunteer@demo.fixmyjilla.test", password },
  { label: "District admin", email: "admin@demo.fixmyjilla.test", password },
  { label: "Superadmin", email: "superadmin@demo.fixmyjilla.test", password },
];
