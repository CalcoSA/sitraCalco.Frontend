import { InventoryCountNumber } from './inventory.model';

export interface SiesaExportParameters {
  detailRecordType: string;
  detailRecordSubtype: string;
  detailRecordVersion: string;
  companyCode: string;
  reservedField: string;
  auxiliaryLocation: string;
  lotCode: string;
  labelNumber: string;
  count_1_1: string;
  count_2_1: string;
  count_1_2: string;
  count_2_2: string;
  count_3_2: string;
  barcode: string;
  detailExtension1: string;
  detailExtension2: string;
  headerRecordType: string;
  headerRecordSubtype: string;
  headerRecordVersion: string;
  footerRecordType: string;
  footerRecordSubtype: string;
  footerRecordVersion: string;
}

export interface InventoryExportItem {
  productId: number;
  reference: string;
  productName: string;
  unitOfMeasure: string;
  planId: string | null;
  countNumber: InventoryCountNumber;
  countValue: string | null;
  open: string | null;
  closed: string | null;
  multiplicationValue: string | null;
}

export interface InventoryExportDiagnostic {
  code: string;
  message: string;
  productId?: number | null;
  unitOfMeasure?: string | null;
}

export interface InventoryExportExecution {
  inventoryExecutionId: string;
  inventoryConfigurationId: number;
  inventoryConfigurationName: string | null;
  sectionId: number;
  sectionName: string | null;
  f410: string | null;
  items: InventoryExportItem[];
  diagnostics: InventoryExportDiagnostic[];
}

export interface InventoryExportCenter {
  solutionCenterId: number;
  solutionCenterCode: string;
  solutionCenterName: string;
  siesaWarehouseCode: string;
  inventories: InventoryExportExecution[];
}

export interface InventoryExportResult {
  date: string;
  siesaParameters: SiesaExportParameters;
  solutionCenters: InventoryExportCenter[];
}

export interface SiesaPlaneFile {
  fileName: string;
  content: string;
}

export type ErpExportSelectionMode = 'ALL' | 'SELECTED';