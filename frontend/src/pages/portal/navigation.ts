import { Activity, Archive, BadgeIndianRupee, Barcode, Boxes, Building2, ChartNoAxesCombined, ClipboardCheck, FileInput,
  Headphones, LayoutGrid, MapPin, MessageSquare, Package, PackagePlus, ScrollText, Settings2, Shield, Truck, UserRound, UsersRound,
  type LucideIcon } from "lucide-react";

export type PortalPage = { path: string; label: string; icon: LucideIcon; permission?: string; empty?: string };

export const clientPages: readonly PortalPage[] = [
  { path: "", label: "Overview", icon: LayoutGrid },
  { path: "orders", label: "Orders", icon: Boxes, permission: "orders.read" },
  { path: "shipments", label: "Shipments", icon: Truck, permission: "shipments.read" },
  { path: "create-shipment", label: "Create shipment", icon: PackagePlus, permission: "shipments.create" },
  { path: "shipment-activity", label: "Booking and pickups", icon: Activity, permission: "shipments.read" },
  { path: "imports", label: "Imports", icon: FileInput, permission: "orders.create" },
  { path: "tracking", label: "Tracking", icon: MapPin, permission: "tracking.read" },
  { path: "labels", label: "Labels", icon: Barcode, permission: "labels.read" },
  { path: "reports", label: "Reports", icon: ChartNoAxesCombined, permission: "reports.read", empty: "Reports will appear when this workspace has operational data." },
  { path: "financial", label: "COD & settlements", icon: BadgeIndianRupee, permission: "financial.read" },
  { path: "support", label: "Support", icon: Headphones, permission: "support.read" },
  { path: "team", label: "Team", icon: UsersRound, permission: "members.read" },
  { path: "onboarding", label: "Business onboarding", icon: ClipboardCheck, permission: "tenant.onboarding.read" },
  { path: "billing", label: "Subscription & billing", icon: BadgeIndianRupee, permission: "billing.read", empty: "Plans, invoices, and billing will appear once subscriptions are available." },
  { path: "settings", label: "Settings", icon: Settings2, permission: "settings.read" },
  { path: "profile", label: "Profile", icon: UserRound },
];

export const adminPages: readonly PortalPage[] = [
  { path: "", label: "Platform overview", icon: LayoutGrid },
  { path: "businesses", label: "Businesses", icon: Building2, permission: "platform.clients.read" },
  { path: "access", label: "Access management", icon: UsersRound, permission: "platform.clients.read" },
  { path: "approvals", label: "Business approvals", icon: ClipboardCheck, permission: "platform.clients.manage", empty: "The business review queue will appear when the approval workflow is available." },
  { path: "plans", label: "Plans", icon: Archive, permission: "platform.subscriptions.manage", empty: "Plans will appear when subscription configuration is available." },
  { path: "couriers", label: "Courier providers", icon: Truck, permission: "platform.couriers.manage", empty: "Verified courier providers will appear when integrations are configured." },
  { path: "assignments", label: "Service assignments", icon: Package, permission: "platform.couriers.manage", empty: "Business service assignments will appear when they are enabled." },
  { path: "subscriptions", label: "Subscriptions", icon: ScrollText, permission: "platform.subscriptions.manage", empty: "Subscription records will appear when billing is available." },
  { path: "payments", label: "Payments", icon: BadgeIndianRupee, permission: "platform.subscriptions.manage", empty: "Payment records will appear when payment processing is available." },
  { path: "financial", label: "Financial oversight", icon: BadgeIndianRupee, permission: "platform.financial.read" },
  { path: "communications", label: "Communications", icon: MessageSquare, permission: "platform.communications.read" },
  { path: "shipments", label: "Shipment monitoring", icon: MapPin, permission: "platform.couriers.manage" },
  { path: "tracking", label: "Tracking monitoring", icon: Activity, permission: "platform.couriers.manage" },
  { path: "labels", label: "Label monitoring", icon: Barcode, permission: "platform.couriers.manage" },
  { path: "jobs", label: "Operations", icon: Activity, permission: "operations.jobs.read", empty: "Background job operations will appear when workers have been invoked." },
  { path: "support", label: "Support", icon: Headphones, permission: "platform.support.read" },
  { path: "audit", label: "Audit logs", icon: Shield, permission: "platform.audit.read" },
  { path: "settings", label: "Platform settings", icon: Settings2, permission: "platform.settings.read" },
];
