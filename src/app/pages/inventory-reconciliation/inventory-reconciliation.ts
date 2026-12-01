import { InventoryCountNumber, InventoryHistoryCount, InventoryHistoryDay, InventoryHistoryProduct, } from '../../models/inventory.model';
import { DateAdapter, MAT_DATE_FORMATS, MAT_DATE_LOCALE, MatNativeDateModule, NativeDateAdapter, } from '@angular/material/core';
import { InventoryAvailableOption, InventoryAvailableSectionOption, } from '../../models/inventory-configuration.model';
import { InventoryConfigurationService, } from '../../services/inventory-configuration.service';
import { MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { SolutionCenterService, } from '../../services/solution-center.service';
import { MatProgressSpinnerModule, } from '@angular/material/progress-spinner';
import { ResponseModalService, } from '../../services/response-modal.service';
import { Component, computed, inject, OnInit, signal, } from '@angular/core';
import { SolutionCenter, } from '../../models/solution-center.model';
import { InventoryService, } from '../../services/inventory.service';
import { MatDatepickerModule, } from '@angular/material/datepicker';
import { FormBuilder, ReactiveFormsModule, } from '@angular/forms';
import { MatFormFieldModule, } from '@angular/material/form-field';
import { SectionService, } from '../../services/section.service';
import { MatTooltipModule, } from '@angular/material/tooltip';
import { MatSelectModule, } from '@angular/material/select';
import { MatButtonModule, } from '@angular/material/button';
import { MatInputModule, } from '@angular/material/input';
import { MatIconModule, } from '@angular/material/icon';
import { TemplateRef, ViewChild } from '@angular/core';
import { Workbook } from 'exceljs';
import { finalize, } from 'rxjs';

const COLOMBIAN_DATE_INPUT_FORMAT = {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
};

const COLOMBIAN_DATE_FORMATS = {
  parse: {
    dateInput: COLOMBIAN_DATE_INPUT_FORMAT,
  },

  display: {
    dateInput: COLOMBIAN_DATE_INPUT_FORMAT,

    monthYearLabel: {
      month: 'short',
      year: 'numeric',
    },

    dateA11yLabel: {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    },

    monthYearA11yLabel: {
      month: 'long',
      year: 'numeric',
    },
  },
};

class ColombianDateAdapter extends NativeDateAdapter {

  override format(date: Date, displayFormat: Object): string {
    if (displayFormat === COLOMBIAN_DATE_INPUT_FORMAT) {

      const day = String(date.getDate()).padStart(2, '0');
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const year = date.getFullYear();

      return `${day}/${month}/${year}`;
    }

    return super.format(date, displayFormat);
  }
}

@Component({
  selector: 'app-inventory-reconciliation',
  standalone: true,
  imports: [
    MatProgressSpinnerModule,
    MatNativeDateModule,
    MatDatepickerModule,
    ReactiveFormsModule,
    MatFormFieldModule,
    MatTooltipModule,
    MatSelectModule,
    MatButtonModule,
    MatDialogModule,
    MatInputModule,
    MatIconModule,
  ],
  providers: [
    {
      provide: MAT_DATE_LOCALE,
      useValue: 'es-CO',
    },
    {
      provide: DateAdapter,
      useClass: ColombianDateAdapter,
    },
    {
      provide: MAT_DATE_FORMATS,
      useValue: COLOMBIAN_DATE_FORMATS,
    },
  ],
  templateUrl: './inventory-reconciliation.html',
})

export class InventoryReconciliation implements OnInit {
  
  @ViewChild('observationModal')
  private observationModalTemplate!: TemplateRef<unknown>;

  private readonly inventoryConfigurationService = inject(InventoryConfigurationService);
  private readonly solutionCenterService = inject(SolutionCenterService);
  private readonly responseModalService = inject(ResponseModalService);
  private readonly inventoryService = inject(InventoryService);
  private readonly sectionService = inject(SectionService);
  private readonly formBuilder = inject(FormBuilder);
  private readonly dialog = inject(MatDialog);  
  
  readonly selectedObservationProduct = signal<InventoryHistoryProduct | null>(null);
  readonly selectedObservationCount = signal<InventoryHistoryCount | null>(null);
  readonly selectedSolutionCenter = signal<SolutionCenter | null>(null);
  readonly sections = signal<InventoryAvailableSectionOption[]>([]);
  readonly inventories = signal<InventoryAvailableOption[]>([]);
  readonly solutionCenters = signal<SolutionCenter[]>([]);
  readonly history = signal<InventoryHistoryDay[]>([]);

  readonly loadingSolutionCenters = signal(false);
  readonly loadingInventories = signal(false);
  readonly savingObservation = signal(false);
  readonly loadingSections = signal(false);
  readonly loadingHistory = signal(false);
  readonly exportingExcel = signal(false);
  readonly validationError = signal('');
  
  private observationDialogRef: MatDialogRef<unknown> | null = null;

  readonly filterForm = this.formBuilder.group({
    from: this.formBuilder.control<Date | null>(null),
    to: this.formBuilder.control<Date | null>(null),
    solutionCenterId: this.formBuilder.control<number | null>(null),
    inventoryConfigurationId: this.formBuilder.control<number | null>({ value: null, disabled: true, }),
    sectionId: this.formBuilder.control<number | null>({ value: null, disabled: true, }),
  });

  readonly observationForm = this.formBuilder.group({
    observations: this.formBuilder.nonNullable.control(''),
    append: this.formBuilder.nonNullable.control(true),
  });

  readonly tableSections = computed(() => {
    const sections = new Map<number, {
      sectionId: number;
      sectionName: string;
      products: Map<string, InventoryHistoryProduct>;
    }>();

    for (const record of this.history()) {
      if (!sections.has(record.sectionId)) {
        sections.set(record.sectionId, {
          sectionId: record.sectionId,
          sectionName: record.sectionName,
          products: new Map<string, InventoryHistoryProduct>()
        });
      }

      const section = sections.get(record.sectionId)!;

      for (const product of record.products) {
        const key = JSON.stringify([
          product.reference,
          product.unitOfMeasure
        ]);

        if (!section.products.has(key)) {
          section.products.set(key, product);
        }
      }
    }

    return [...sections.values()].map(section => ({
      sectionId: section.sectionId,
      sectionName: section.sectionName,
      products: [...section.products.values()]
    }));
  });

  readonly historyDates = computed(() => {
    const dates = new Map<string, Set<InventoryCountNumber>>();

    for (const record of this.history()) {
      if (!dates.has(record.date)) {
        dates.set(record.date, new Set<InventoryCountNumber>());
      }

      for (const product of record.products) {
        for (const count of product.counts) {
          dates.get(record.date)!.add(count.countNumber);
        }
      }
    }

    return [...dates.entries()]
      .sort(([dateA], [dateB]) => dateA.localeCompare(dateB))
      .map(([date, countNumbers]) => ({
        date,
        countNumbers: [...countNumbers].sort((a, b) => a - b)
      }));
  });

  readonly totalHistoryColumns = computed(() => {
    const columnsPerCount = this.isWarehouse ? 5 : 6;

    return 3 + this.historyDates().reduce((total, date) => total + date.countNumbers.length * columnsPerCount, 0);
  });

  ngOnInit(): void {
    this.loadSolutionCenters();
  }

  private loadSolutionCenters(): void {
    this.loadingSolutionCenters.set(true);
    this.solutionCenterService
      .getAllCenters()
      .pipe(
        finalize(
          () => {
            this.loadingSolutionCenters.set(false);
          }
        )
      )
      .subscribe({
        next: response => {

          if (!response.isSuccess) {
            this.solutionCenters.set([]);
            this.responseModalService.show('error', 'Error al cargar', response.message || 'No fue posible consultar los centros de solución.');
            return;
          }

          this.solutionCenters.set((response.result ?? []).filter(center => center.isActive));
        },

        error: error => {
          this.solutionCenters.set([]);
          this.showHttpError(error, 'Error al consultar centros', 'Ocurrió un error al consultar los centros de solución.');
        },
      });
  }

  onSolutionCenterSelected(solutionCenterId: number | null): void {
    this.history.set([]);
    this.inventories.set([]);
    this.sections.set([]);
    this.selectedSolutionCenter.set(null);

    this.filterForm.controls.inventoryConfigurationId.reset(null, { emitEvent: false, });
    this.filterForm.controls.sectionId.reset(null, { emitEvent: false, });
    this.filterForm.controls.inventoryConfigurationId.disable({ emitEvent: false,});
    this.filterForm.controls.sectionId.disable({ emitEvent: false, });

    if (!solutionCenterId) {
      return;
    }

    const selected = this.solutionCenters().find(center => center.solutionCenterId === solutionCenterId) ?? null;

    this.selectedSolutionCenter.set(selected);
    this.loadingInventories.set(true);
    this.inventoryConfigurationService
      .getAllConfigurations(solutionCenterId)
      .pipe(
        finalize(
          () => {
            this.loadingInventories.set(false);
          }
        )
      )
      .subscribe({
        next: response => {

          if (!response.isSuccess) {
            this.inventories.set([]);
            return;
          }

          this.inventories.set(response.result ?? []);
          this.filterForm.controls.inventoryConfigurationId.enable({ emitEvent: false, });
        },

        error: error => {
          this.inventories.set([]);
          this.showHttpError(error, 'Error al consultar inventarios', 'Ocurrió un error al consultar las configuraciones de inventario.');
        },
      });
  }

  onInventorySelected(inventoryConfigurationId: number | null): void {
    this.history.set([]);
    this.sections.set([]);

    this.filterForm.controls.sectionId.reset(null, { emitEvent: false, });
    this.filterForm.controls.sectionId.disable({ emitEvent: false, });

    const solutionCenterId = this.filterForm.controls.solutionCenterId.value;

    if (!solutionCenterId || !inventoryConfigurationId) {
      return;
    }

    this.loadingSections.set(true);
    this.sectionService
      .getAllByConfiguration(solutionCenterId, inventoryConfigurationId)
      .pipe(
        finalize(
          () => {
            this.loadingSections.set(false);
          }
        )
      )
      .subscribe({
        next: response => {

          if (!response.isSuccess) {
            this.sections.set([]);
            return;
          }

          this.sections.set(response.result ?? []);
          this.filterForm.controls.sectionId.enable({ emitEvent: false });
        },

        error: error => {
          this.sections.set([]);
          this.showHttpError(error, 'Error al consultar secciones', 'Ocurrió un error al consultar las secciones.');
        },
      });
  }

  onSectionSelected(): void {
    this.history.set([]);
  }

  searchHistory(): void {

    if (this.loadingHistory()) {
      return;
    }

    this.validationError.set('');

    const { from, to, solutionCenterId, inventoryConfigurationId, sectionId, } = this.filterForm.getRawValue();

    if (!from) {
      this.validationError.set('Debes seleccionar la fecha inicial.');
      return;
    }

    if (!solutionCenterId || !inventoryConfigurationId) {
      this.validationError.set('Debes seleccionar el centro de solución y el inventario.');
      return;
    }

    if (to && from.getTime() > to.getTime()) {
      this.validationError.set('La fecha inicial no puede ser posterior a la fecha final.');
      return;
    }

    const fromValue = this.formatDate(from);
    const toValue = to ? this.formatDate(to) : null;

    this.loadingHistory.set(true);
    this.inventoryService
      .getHistory(fromValue, toValue, solutionCenterId, inventoryConfigurationId, sectionId)
      .pipe(
        finalize(
          () => {
            this.loadingHistory.set(false);
          }
        )
      )
      .subscribe({
        next: response => {

          if (!response.isSuccess) {
            this.history.set([]);
            this.responseModalService.show('warning', 'Sin resultados', response.message || 'No se encontraron inventarios para los filtros seleccionados.');
            return;
          }

          this.history.set(response.result ?? []);
        },

        error: error => {
          this.history.set([]);
          this.showHttpError(error, 'Error al consultar historial', 'Ocurrió un error al consultar el historial de inventarios.');
        },
      });
  }

  clearFilters(): void {

    if (this.loadingHistory()) {
      return;
    }

    this.filterForm.reset({ from: null, to: null, solutionCenterId: null, inventoryConfigurationId: null, sectionId: null, });
    this.filterForm.controls.inventoryConfigurationId.disable({ emitEvent: false, });
    this.filterForm.controls.sectionId.disable({ emitEvent: false, });

    this.selectedSolutionCenter.set(null);
    this.inventories.set([]);
    this.sections.set([]);
    this.history.set([]);
    this.validationError.set('');
  }

  private formatDate(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');

    return `${year}-${month}-${day}`;
  }

  formatHistoryDate(value: string): string {
    const [ year, month, day, ] = value.split('-');

    if (!year || !month || !day) {
      return value;
    }

    return `${day}/${month}/${year}`;
  }

  getCountNumbers(day: InventoryHistoryDay): InventoryCountNumber[] {
    const numbers = new Set<InventoryCountNumber>();

    for (const product of day.products) {
      for (const count of product.counts) {
        if (count.countNumber === 1 || count.countNumber === 2 || count.countNumber === 3) {
          numbers.add(count.countNumber);
        }
      }
    }

    return [ ...numbers, ].sort((a, b) => a - b);
  }

  getHistoryCount(date: string, sectionId: number, reference: string, unitOfMeasure: string, countNumber: InventoryCountNumber): InventoryHistoryCount | null {

    for (const record of this.history()) {
      if (record.date !== date || record.sectionId !== sectionId) {
        continue;
      }

      const product = record.products.find(item =>
        item.reference === reference &&
        item.unitOfMeasure === unitOfMeasure
      );

      const count = product?.counts.find(item =>
        item.countNumber === countNumber
      );

      if (count) {
        return count;
      }
    }

    return null;
  }

  getDifference(count: InventoryHistoryCount): number | null {
    if (count.multiplicationValue === null || count.multiplicationValue === undefined || count.siesaStock === null || count.siesaStock === undefined) {
      return null;
    }

    const difference = count.multiplicationValue - count.siesaStock;
    return Number(difference.toFixed(4));
  }

  get isWarehouse(): boolean {
    return (this.selectedSolutionCenter() ?.solutionCenterTypeId === 1);
  }

  get isPointOfSale(): boolean {
    return (this.selectedSolutionCenter() ?.solutionCenterTypeId === 2);
  }

  getDateColumnSpan(countNumbers: InventoryCountNumber[]): number {
    return countNumbers.length * (this.isWarehouse ? 5 : 6);
  }

  private showHttpError(error: any, title: string, fallback: string): void {
    const message = error.status === 0 ? 'No fue posible comunicarse con el servidor.' : error.error?.message || fallback;
    this.responseModalService.show('error', title, message);
  }

  openObservationModal(product: InventoryHistoryProduct, count: InventoryHistoryCount): void {
    this.selectedObservationProduct.set(product);
    this.selectedObservationCount.set(count);
    this.observationForm.reset({ observations: '', append: !!count.observations, });
    this.observationDialogRef = this.dialog.open(
      this.observationModalTemplate,
      {
        width: '520px',
        maxWidth: 'calc(100vw - 32px)',
        autoFocus: false,
        disableClose: this.savingObservation(),
      }
    );
    this.observationDialogRef.afterClosed().subscribe(() => {
      this.observationDialogRef = null;
    });
  }

  closeObservationModal(): void {

    if (this.savingObservation()) {
      return;
    }

    this.observationDialogRef?.close();
    this.observationDialogRef = null;

    this.selectedObservationProduct.set(null);
    this.selectedObservationCount.set(null);
    this.observationForm.reset({ observations: '', append: false, });
  }

  saveObservation(): void {

    if (this.savingObservation()) {
      return;
    }

    const count = this.selectedObservationCount();

    if (!count) {
      return;
    }

    const observations = this.observationForm.controls.observations.value.trim();

    if (!observations) {
      this.responseModalService.show('warning', 'Observación requerida', 'Debes escribir una observación.');
      return;
    }

    const append = this.observationForm.controls.append.value;

    this.savingObservation.set(true);
    this.inventoryService
      .updateObservations(count.inventoryId, { observations, append, })
      .pipe(
        finalize(() => {
          this.savingObservation.set(false);
        })
      )
      .subscribe({
        next: response => {

          if (!response.isSuccess) {
            this.responseModalService.show('error', 'No se pudo guardar', response.message || 'No fue posible guardar la observación.');
            return;
          }

          this.observationDialogRef?.close();
          this.observationDialogRef = null;

          this.selectedObservationProduct.set(null);
          this.selectedObservationCount.set(null);
          this.observationForm.reset({ observations: '', append: true, });
          this.responseModalService.show('success', 'Observación guardada', response.message || 'La observación fue guardada correctamente.');
          this.searchHistory();
        },

        error: error => {
          this.showHttpError(error, 'Error al guardar observación', 'Ocurrió un error al guardar la observación.');
        },
      });
  }

  async exportHistoryExcel(): Promise<void> {

    if (this.exportingExcel() || this.loadingHistory() || this.savingObservation() || this.history().length === 0) {
      return;
    }

    this.exportingExcel.set(true);

    try {

      const solutionCenter = this.selectedSolutionCenter();
      const inventory = this.inventories().find(item => item.inventoryConfigurationId === this.filterForm.controls.inventoryConfigurationId.value);
      const dates = this.historyDates();
      const sections = this.tableSections();
      const isWarehouse = this.isWarehouse;

      const columnsPerCount = isWarehouse ? 5 : 6;

      const totalColumns = this.totalHistoryColumns();

      const workbook = new Workbook();

      workbook.creator = 'SITRA CALCO S.A';
      workbook.created = new Date();

      const worksheet = workbook.addWorksheet(
        'Conciliación de inventarios',
        {
          views: [
            {
              state: 'frozen',
              xSplit: 3,
              ySplit: 7,
              showGridLines: false,
            }
          ],
        }
      );

      worksheet.mergeCells(1, 1, 1, totalColumns);
      worksheet.getCell('A1').value = 'CONCILIACIÓN DE INVENTARIOS';

      worksheet.getCell('A1').font = {
        bold: true,
        size: 16,
        color: { argb: 'FFFFFFFF' },
      };

      worksheet.getCell('A1').fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF4B2E1F' },
      };

      worksheet.getCell('A1').alignment = {
        horizontal: 'left',
        vertical: 'middle',
      };

      worksheet.getRow(1).height = 32;

      worksheet.mergeCells(2, 1, 2, totalColumns);
      worksheet.getCell('A2').value = `Centro de solución: ${ solutionCenter?.solutionCenterCode ?? '' } - ${ solutionCenter?.solutionCenterName ?? '' }`;

      worksheet.mergeCells(3, 1, 3, totalColumns);
      worksheet.getCell('A3').value = `Inventario: ${ inventory?.inventoryConfigurationName ?? '' }`;

      worksheet.mergeCells(4, 1, 4, totalColumns);

      const firstDate = dates[0]?.date;
      const lastDate = dates[dates.length - 1]?.date;

      worksheet.getCell('A4').value = firstDate ? `Periodo: ${this.formatHistoryDate(firstDate)}${ lastDate && lastDate !== firstDate ? ` - ${this.formatHistoryDate(lastDate)}` : '' }` : 'Periodo: —';

      for (let row = 2; row <= 4; row++) {

        worksheet.getCell(row, 1).font = {
          bold: true,
          size: 11,
          color: { argb: 'FF4B2E1F' },
        };

        worksheet.getCell(row, 1).alignment = {
          vertical: 'middle',
        };

        worksheet.getRow(row).height = 23;
      }

      worksheet.mergeCells('A5:A7');
      worksheet.mergeCells('B5:B7');
      worksheet.mergeCells('C5:C7');

      worksheet.getCell('A5').value = 'Referencia';
      worksheet.getCell('B5').value = 'Producto';
      worksheet.getCell('C5').value = 'Unidad de medida';

      worksheet.getColumn(1).width = 15;
      worksheet.getColumn(2).width = 38;
      worksheet.getColumn(3).width = 24;

      let currentColumn = 4;

      for (const date of dates) {

        const dateColumns = date.countNumbers.length * columnsPerCount;

        worksheet.mergeCells(5, currentColumn, 5, currentColumn + dateColumns - 1);
        worksheet.getCell(5, currentColumn).value = this.formatHistoryDate(date.date);

        for (const countNumber of date.countNumbers) {

          worksheet.mergeCells(6, currentColumn, 6, currentColumn + columnsPerCount - 1);
          worksheet.getCell(6, currentColumn).value = `Conteo ${countNumber}`;

          const headers = isWarehouse
            ? [
                'Valor',
                'Factor',
                'Existencia Siesa',
                'Diferencia',
                'Comentario',
              ]
            : [
                'Abierto',
                'Cerrado',
                'Factor',
                'Existencia Siesa',
                'Diferencia',
                'Comentario',
              ];

          for (const header of headers) {

            worksheet.getCell(7, currentColumn).value = header;
            worksheet.getColumn(currentColumn).width = header === 'Comentario' ? 42 : header === 'Existencia Siesa' ? 20 : 16;

            currentColumn++;
          }
        }
      }

      for (let row = 5; row <= 7; row++) {

        worksheet.getRow(row).height = 26;

        for (let column = 1; column <= totalColumns; column++) {

          const cell = worksheet.getCell(row, column);

          cell.font = {
            bold: true,
            size: 11,
            color: {
              argb: row === 5
                ? 'FFFFFFFF'
                : 'FF4B2E1F',
            },
          };

          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: {
              argb: row === 5
                ? 'FF4B2E1F'
                : row === 6
                  ? 'FFF7E8D8'
                  : 'FFFFF8EF',
            },
          };

          cell.alignment = {
            horizontal: 'center',
            vertical: 'middle',
            wrapText: true,
          };

          cell.border = {
            top: {
              style: 'thin',
              color: { argb: 'FFE0CDBB' },
            },
            bottom: {
              style: 'thin',
              color: { argb: 'FFE0CDBB' },
            },
            left: {
              style: 'thin',
              color: { argb: 'FFE0CDBB' },
            },
            right: {
              style: 'thin',
              color: { argb: 'FFE0CDBB' },
            },
          };
        }
      }

      let rowNumber = 8;

      for (const section of sections) {

        worksheet.mergeCells(rowNumber, 1, rowNumber, totalColumns);

        const sectionCell = worksheet.getCell(rowNumber, 1);

        sectionCell.value = section.sectionName;

        sectionCell.font = {
          bold: true,
          size: 12,
          color: { argb: 'FF4B2E1F' },
        };

        sectionCell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFF7E8D8' },
        };

        sectionCell.alignment = {
          horizontal: 'left',
          vertical: 'middle',
        };

        worksheet.getRow(rowNumber).height = 28;

        rowNumber++;

        for (const product of section.products) {

          const values: (string | number | null)[] = [
            product.reference,
            product.productName,
            product.unitOfMeasure,
          ];

          for (const date of dates) {

            for (const countNumber of date.countNumbers) {

              const count = this.getHistoryCount(date.date, section.sectionId, product.reference, product.unitOfMeasure, countNumber);

              if (!count) {

                for (let i = 0; i < columnsPerCount; i++) {
                  values.push(null);
                }

                continue;
              }

              if (isWarehouse) {

                values.push(count.countValue ?? null);

              } else {

                values.push(count.open ?? null, count.closed ?? null);
              }

              values.push(
                count.multiplicationValue ?? null,
                count.siesaStock ?? null,
                this.getDifference(count),
                count.observations ?? ''
              );
            }
          }

          const row = worksheet.getRow(rowNumber);

          row.values = values;
          row.height = 26;

          for (let column = 1; column <= totalColumns; column++) {

            const cell = row.getCell(column);

            cell.font = {
              size: 11,
              color: { argb: 'FF4B2E1F' },
              bold: column === 2,
            };

            cell.fill = {
              type: 'pattern',
              pattern: 'solid',
              fgColor: {
                argb: rowNumber % 2 === 0
                  ? 'FFFFFFFF'
                  : 'FFFFFAF5',
              },
            };

            cell.alignment = {
              vertical: 'middle',
              horizontal:
                column <= 3 ||
                typeof cell.value === 'string'
                  ? 'left'
                  : 'center',
              wrapText: true,
            };

            cell.border = {
              bottom: {
                style: 'thin',
                color: { argb: 'FFEBE6E2' },
              },
            };

            if (typeof cell.value === 'number') {
              cell.numFmt = '0.####';
            }

            if (
              typeof cell.value === 'string' &&
              cell.value.length > 40
            ) {

              row.height = Math.min(
                409,
                Math.max(
                  row.height ?? 26,
                  Math.ceil(cell.value.length / 35) * 16
                )
              );
            }
          }

          row.getCell(1).numFmt = '@';

          rowNumber++;
        }
      }

      const buffer = await workbook.xlsx.writeBuffer();

      const blob = new Blob(
        [new Uint8Array(buffer)],
        {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }
      );

      const url = URL.createObjectURL(blob);

      const link = document.createElement('a');

      const centerCode =
        solutionCenter?.solutionCenterCode ?? 'CENTRO';

      const inventoryName =
        inventory?.inventoryConfigurationName ?? 'INVENTARIO';

      const fileName = [
        'Conciliacion',
        centerCode,
        inventoryName,
        firstDate ?? 'historial',
        lastDate !== firstDate ? lastDate : '',
      ]
        .filter(Boolean)
        .join('_')
        .replace(/[\\/:*?"<>|]/g, '-');

      link.href = url;
      link.download = `${fileName}.xlsx`;

      document.body.appendChild(link);

      link.click();
      link.remove();

      setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 1000);

    } catch (error) {

      console.error('Error exportando historial:', error);

      this.responseModalService.show(
        'error',
        'Error al exportar',
        'No fue posible generar el archivo de Excel.'
      );

    } finally {

      this.exportingExcel.set(false);
    }
  }
}