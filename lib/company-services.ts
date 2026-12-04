export const suggestedServiceNames = [
  'Social Media',
  'Criação de site / landing page',
  'Criação de CRM',
  'Gestão de Meta Ads',
  'Gestão de Google Ads',
] as const;

export type CompanyServiceView = { id: string; name: string; active: boolean };

export type CatalogChange =
  | { type: 'save'; id?: string; name: string }
  | { type: 'availability'; id: string; active: boolean }
  | { type: 'suggestions' };

export type ClientServicesView = {
  assigned: CompanyServiceView[];
  available: CompanyServiceView[];
  isActive: boolean;
  canManage: boolean;
};
