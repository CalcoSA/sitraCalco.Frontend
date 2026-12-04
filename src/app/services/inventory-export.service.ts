import { InventoryExportCenter, InventoryExportExecution, InventoryExportItem, InventoryExportResult, SiesaExportParameters, SiesaPlaneFile } from '../models/inventory-export.model';
import { HttpClient, HttpParams } from '@angular/common/http';
import { ApiResponse } from '../models/api-response.model';
import { inject, Injectable } from '@angular/core';
import { apiConfig } from '../config/api.config';
import { Observable } from 'rxjs';
import JSZip from 'jszip';

@Injectable({
  providedIn: 'root'
})

export class InventoryExportService {

  private readonly http = inject(HttpClient);

  getSiesa(date: string, solutionCenterIds: number[] = []): Observable<ApiResponse<InventoryExportResult>> {
    let params = new HttpParams().set('date', date);

    for (const id of [...new Set(solutionCenterIds)]) {
      params = params.append('solutionCenterIds', String(id));
    }

    return this.http.get<ApiResponse<InventoryExportResult>>(`${apiConfig.inventoryBaseUrl}/InventoryExport/siesa`, { params });
  }

  buildFiles(data: InventoryExportResult): SiesaPlaneFile[] {

    if (!data.siesaParameters) {
      throw new Error('No se recibieron parámetros SIESA.');
    }

    if (!data.solutionCenters?.length) {
      throw new Error('No se encontraron inventarios para la fecha seleccionada.');
    }

    const files: SiesaPlaneFile[] = [];
    const usedNames = new Set<string>();

    for (const center of data.solutionCenters) {

      const content = this.buildCenterPlane(center, data.siesaParameters);
      const configurationNames = [...new Set(center.inventories.map(i => i.inventoryConfigurationName).filter((name): name is string => !!name))];
      const configurationName = configurationNames.length === 1 ? configurationNames[0] : 'VARIOS_INVENTARIOS';
      const f410Values = [...new Set(center.inventories.map(i => i.f410).filter((f410): f410 is string => !!f410))];
      const f410Name = f410Values.length === 1 ? f410Values[0] : 'MULTIF410';
      const baseName = `${this.safeName(center.solutionCenterName)}` + `-${this.safeName(configurationName)}` + `-${f410Name}`;

      let fileName = `${baseName}-PlanosPDV.txt`;

      if (usedNames.has(fileName)) {
        fileName = `${baseName}-${this.safeName(center.solutionCenterCode)}` + `-${center.solutionCenterId}-PlanosPDV.txt`;
      }

      usedNames.add(fileName);
      files.push({ fileName, content });
    }

    return files;
  }

  private buildCenterPlane(center: InventoryExportCenter, params: SiesaExportParameters): string {

    if (!center.inventories?.length) {
      throw new Error(`${center.solutionCenterCode}: no tiene inventarios para exportar.`);
    }

    const lines: string[] = [];
    let sequence = 1;

    lines.push(this.buildControlRecord(sequence++, params.headerRecordType, params.headerRecordSubtype, params.headerRecordVersion, params.companyCode));

    for (const inventory of center.inventories) {

      if (inventory.diagnostics?.length) {
        const messages = inventory.diagnostics.map(d => d.message).join('; ');

        throw new Error(`${center.solutionCenterCode} / ` + `${inventory.sectionName}: ${messages}`);
      }

      if (!inventory.f410) {
        throw new Error(`${center.solutionCenterCode} / ` + `${inventory.sectionName}: no tiene F410.`);
      }

      const items = this.getLastCountItems(inventory);

      if (!items.length) {
        throw new Error(`${center.solutionCenterCode} / ` + `${inventory.sectionName}: no tiene productos para exportar.`);
      }

      for (const item of items) {
        lines.push(this.buildDetailRecord(sequence++, center.siesaWarehouseCode, inventory.f410, item, params));
      }
    }

    lines.push(this.buildControlRecord(sequence, params.footerRecordType, params.footerRecordSubtype, params.footerRecordVersion, params.companyCode));

    return lines.join('\r\n');
  }

  private getLastCountItems(inventory: InventoryExportExecution): InventoryExportItem[] {

    const latest = new Map<string, InventoryExportItem>();

    for (const item of inventory.items ?? []) {

      if (![1, 2, 3].includes(item.countNumber)) {
        throw new Error(`Conteo inválido para ${item.reference}.`);
      }

      const key = JSON.stringify([item.productId, item.reference, item.unitOfMeasure]);

      const previous = latest.get(key);

      if (!previous || item.countNumber > previous.countNumber) {
        latest.set(key, item);
      } else if (item.countNumber === previous.countNumber) {
        throw new Error(`Conteo ${item.countNumber} duplicado para ` + `${item.reference} en ${inventory.sectionName}.`);
      }
    }

    return [...latest.values()];
  }

  private buildControlRecord(sequence: number, type: string, subtype: string, version: string, companyCode: string): string {

    const line = [
      this.padDigits(String(sequence), 7, 'Consecutivo'),
      this.fixed(type, 4, 'Tipo de registro'),
      this.fixed(subtype, 2, 'Subtipo de registro'),
      this.fixed(version, 2, 'Versión de registro'),
      this.fixed(companyCode, 3, 'Código de compañía')
    ].join('');

    if (line.length !== 18) {
      throw new Error('La cabecera o cierre no tiene 18 caracteres.');
    }

    return line;
  }

  private buildDetailRecord(sequence: number, warehouseCode: string, f410: string, item: InventoryExportItem, params: SiesaExportParameters): string {

    if (item.multiplicationValue === null || item.multiplicationValue === undefined) {
      throw new Error(`El producto ${item.reference} no tiene multiplicationValue ` + `en su último conteo.`);
    }

    const quantity = this.formatQuantity(item.multiplicationValue);

    const line = [
      this.padDigits(String(sequence), 7, 'Consecutivo'),
      this.fixed(params.detailRecordType, 4, 'Tipo detalle'),
      this.fixed(params.detailRecordSubtype, 2, 'Subtipo detalle'),
      this.fixed(params.detailRecordVersion, 2, 'Versión detalle'),
      this.fixed(params.companyCode, 3, 'Compañía'),
      this.padDigits(f410, 8, 'F410'),
      this.fixed(params.reservedField, 55, 'Campo reservado'),
      this.rightPad(warehouseCode, 5, 'Bodega SIESA'),
      this.fixed(params.auxiliaryLocation, 10, 'Ubicación auxiliar'),
      this.fixed(params.lotCode, 15, 'Lote'),
      this.fixed(params.labelNumber, 9, 'Etiqueta'),
      this.fixed(params.count_1_1, 16, 'Conteo 1-1'),
      this.fixed(params.count_2_1, 16, 'Conteo 2-1'),
      quantity,
      this.fixed(params.count_1_2, 16, 'Conteo 1-2'),
      this.fixed(params.count_2_2, 16, 'Conteo 2-2'),
      this.fixed(params.count_3_2, 16, 'Conteo 3-2'),
      this.padDigits(item.reference, 7, 'ID del ítem'),
      this.padDigits(item.reference, 50, 'Referencia del ítem'),
      this.fixed(params.barcode, 20, 'Código de barras'),
      this.fixed(params.detailExtension1, 20, 'Extensión 1'),
      this.fixed(params.detailExtension2, 20, 'Extensión 2')
    ].join('');

    if (line.length !== 333) {
      throw new Error(`El detalle del producto ${item.reference} ` + `tiene ${line.length} caracteres; debe tener 333.`);
    }

    return line;
  }

  private formatQuantity(value: string): string {

    const raw = value.trim();

    if (!/^\d+(?:\.\d{1,4})?$/.test(raw)) {
      throw new Error(`Cantidad SIESA inválida: "${value}".`);
    }

    const [integer, decimals = ''] = raw.split('.');
    const normalizedInteger = integer.replace(/^0+(?=\d)/, '');

    if (normalizedInteger.length > 11) {
      throw new Error(`La cantidad ${value} excede el tamaño del plano.`);
    }

    return (normalizedInteger.padStart(11, '0') + '.' + decimals.padEnd(4, '0'));
  }

  private padDigits(value: string, width: number, field: string): string {

    if (!/^\d+$/.test(value) || value.length > width) {
      throw new Error(`${field} debe ser numérico y tener máximo ${width} dígitos.`);
    }

    return value.padStart(width, '0');
  }

  private fixed(value: string, width: number, field: string): string {

    if (typeof value !== 'string' || value.length !== width || !/^[\x20-\x7E]*$/.test(value)) {
      throw new Error(`${field} debe contener exactamente ${width} caracteres ASCII.`);
    }

    return value;
  }

  private rightPad(value: string, width: number, field: string): string {

    if (!value || value.length > width || !/^[\x20-\x7E]*$/.test(value)) {
      throw new Error(`${field} no puede superar ${width} caracteres ASCII.`);
    }

    return value.padEnd(width, ' ');
  }

  private safeName(value: string): string {
    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'SIN_NOMBRE';
  }

  async downloadFiles(files: SiesaPlaneFile[], date: string, forceZip: boolean): Promise<void> {

    if (!files.length) {
      throw new Error('No existen planos para descargar.');
    }

    if (files.length === 1 && !forceZip) {
      this.downloadBlob(new Blob([files[0].content], { type: 'text/plain;charset=us-ascii' }), files[0].fileName);
      return;
    }

    const zip = new JSZip();
    const dateKey = date.replace(/-/g, '');
    const folder = zip.folder(`PlanosSIESA_${dateKey}`);

    if (!folder) {
      throw new Error('No fue posible crear la carpeta del ZIP.');
    }

    for (const file of files) {
      folder.file(file.fileName, file.content);
    }

    const blob = await zip.generateAsync({
      type: 'blob',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 }
    });

    this.downloadBlob(blob, `PlanosSIESA_${dateKey}.zip`);
  }

  private downloadBlob(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');

    anchor.href = url;
    anchor.download = fileName;
    
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}