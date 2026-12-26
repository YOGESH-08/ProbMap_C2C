/** Local demo accounts. They are only created and shown when DEMO_MODE=true. */
const password = process.env.DEMO_PASSWORD ?? "probmap-demo-2026";

export const demoAccounts = [
  { label: "Citizen", email: "citizen@demo.probmap.test", password },
  { label: "Volunteer", email: "volunteer@demo.probmap.test", password },
  { label: "District admin", email: "admin@demo.probmap.test", password },
  { label: "Superadmin", email: "superadmin@demo.probmap.test", password },
];
