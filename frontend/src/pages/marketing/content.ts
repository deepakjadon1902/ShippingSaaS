import { Barcode, Boxes, MapPin, PackageSearch, Truck, UsersRound } from "lucide-react";

export const publicPages = {
  "/": ["Shipping operations for growing businesses", "Set up a BrajMart Shipping workspace for your business and team."],
  "/features": ["Features", "Explore business workspaces, team access, and planned shipping workflows."],
  "/how-it-works": ["How it works", "Create your account, set up a business, and invite your dispatch team."],
  "/pricing": ["Pricing", "Check BrajMart Shipping plan availability."],
  "/about": ["About", "Learn about BrajMart Shipping and the teams it is designed for."],
  "/contact": ["Contact", "Contact BrajMart about shipping workspace access and onboarding."],
  "/faq": ["FAQ", "Find answers about accounts, business access, couriers, and pricing."],
  "/privacy": ["Privacy Policy", "Read how BrajMart Shipping handles account and business information."],
  "/terms": ["Terms and Conditions", "Read the conditions for using the BrajMart Shipping workspace."],
} as const;

export const publicTitle = (path: keyof typeof publicPages) => `${publicPages[path][0]} | BrajMart Shipping`;

export const features = [
  { icon: Boxes, title: "Business workspaces", description: "Keep each business’s profile, team, and permissions in its own workspace.", current: true },
  { icon: UsersRound, title: "Team access", description: "Invite teammates and assign an owner, manager, operator, or viewer role.", current: true },
  { icon: Truck, title: "Courier services", description: "A shared place to manage courier connections as services are verified and enabled.", current: false },
  { icon: PackageSearch, title: "Orders and shipments", description: "Planned workflows for imports, order preparation, and dispatch.", current: false },
  { icon: MapPin, title: "Tracking", description: "A planned view for courier updates and delivery exceptions.", current: false },
  { icon: Barcode, title: "Shipping labels", description: "Planned label preparation for your packing and dispatch workflow.", current: false },
];

export const onboarding = [
  ["Create and verify your account", "Sign up with your business email and verify it through the link sent to your inbox."],
  ["Set up a business workspace", "Add your business profile. You can create or join more than one business from the same account."],
  ["Invite your team", "Share an invitation with the right role for each teammate."],
  ["Check service availability", "Start shipping as services are enabled for your business."],
];

export const questions = [
  ["Can I manage more than one business?", "Yes. Your account can belong to multiple businesses. Select the business you want to work in from the workspace switcher."],
  ["Who can access my business?", "People with an active membership can access your workspace according to their role. Invitations must be accepted with the matching verified email."],
  ["Can I book shipments or print labels today?", "Account and team setup are available. Shipment booking, tracking, and label workflows will become available as those services are enabled."],
  ["Which couriers are available?", "Courier availability will depend on verified integrations and service access for your business."],
  ["Are subscription prices published?", "Check the pricing page for published plans. You can contact BrajMart for availability questions."],
];
