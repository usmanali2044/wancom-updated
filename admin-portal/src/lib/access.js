export const roleAccess = {
  companyDashboard: ['super_admin', 'manager'],
  dashboard: ['super_admin', 'admin', 'manager', 'finance', 'noc', 'support', 'technician', 'dealer_owner', 'dealer_admin', 'billing_staff', 'support_staff', 'field_agent'],
  customers: ['super_admin', 'admin', 'manager', 'finance', 'noc', 'dealer_owner', 'dealer_admin'],
  feedback: ['super_admin', 'admin', 'manager', 'support', 'support_staff'],
  connectionRequests: ['super_admin', 'admin', 'manager'],
  serviceRequests: ['super_admin', 'admin', 'manager', 'support'],
  packages: ['super_admin', 'admin', 'manager', 'finance'],
  billing: ['super_admin', 'admin', 'manager', 'finance', 'dealer_owner', 'dealer_admin', 'billing_staff', 'field_agent'],
  branchBilling: ['super_admin', 'admin', 'manager'],
  billingReports: ['super_admin', 'admin', 'finance', 'dealer_owner'],
  // Full dealers directory is ISP staff only. Dealer accounts use myDealer.
  dealers: ['super_admin', 'admin', 'finance'],
  myDealer: ['dealer_owner', 'dealer_admin'],
  staff: ['super_admin', 'admin'],
  locations: ['super_admin', 'admin'],
  audit: ['super_admin', 'admin'],
  noc: ['super_admin', 'admin', 'noc'],
  technicianJobs: ['super_admin', 'admin', 'noc', 'support', 'technician'],
  systemConfig: ['super_admin'],
};

export const dealerRoles = ['dealer_owner', 'dealer_admin', 'billing_staff', 'support_staff', 'field_agent'];

export const canAccess = (role, area) => Boolean(role && roleAccess[area]?.includes(role));

export const isDealerRole = (role) => dealerRoles.includes(role);

export function canChangeSubscriberStatus(staff) {
  const override = staff?.permissions?.find(({ resource, action }) => resource === 'customers' && action === 'status');
  return override?.isGranted ?? ['super_admin', 'admin', 'manager', 'noc', 'dealer_owner', 'dealer_admin'].includes(staff?.role);
}
