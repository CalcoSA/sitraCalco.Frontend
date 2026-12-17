import { DateAdapter, MAT_DATE_FORMATS, MAT_DATE_LOCALE, MatNativeDateModule, NativeDateAdapter } from '@angular/material/core';
import { InventoryExportService } from '../../services/inventory-export.service';
import { SolutionCenterService } from '../../services/solution-center.service';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ErpExportSelectionMode } from '../../models/inventory-export.model';
import { ResponseModalService } from '../../services/response-modal.service';
import { SolutionCenter } from '../../models/solution-center.model';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { Component, inject, OnInit, signal } from '@angular/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatButtonModule } from '@angular/material/button';
import { MatInputModule } from '@angular/material/input';
import { MatRadioModule } from '@angular/material/radio';
import { HttpErrorResponse } from '@angular/common/http';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom, finalize } from 'rxjs';

const COLOMBIAN_DATE_INPUT_FORMAT = {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric'
};

const COLOMBIAN_DATE_FORMATS = {
  parse: {
    dateInput: COLOMBIAN_DATE_INPUT_FORMAT
  },

  display: {
    dateInput: COLOMBIAN_DATE_INPUT_FORMAT,

    monthYearLabel: {
      month: 'short',
      year: 'numeric'
    },

    dateA11yLabel: {
      day: '2-digit',
      month: 'long',
      year: 'numeric'
    },

    monthYearA11yLabel: {
      month: 'long',
      year: 'numeric'
    }
  }
};

class ColombianDateAdapter extends NativeDateAdapter {

  override parse(value: unknown, parseFormat: any): Date | null {

    if (typeof value === 'string') {

      const text = value.trim();

      if (!text) {
        return null;
      }

      const match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);

      if (!match) {
        return new Date(NaN);
      }

      const day = Number(match[1]);
      const month = Number(match[2]);
      const year = Number(match[3]);
      const date = new Date(year, month - 1, day);

      if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
        return new Date(NaN);
      }

      return date;
    }

    return super.parse(value, parseFormat);
  }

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
  selector: 'app-erp-files',
  standalone: true,
  imports: [
    MatProgressSpinnerModule,
    MatNativeDateModule,
    MatDatepickerModule,
    ReactiveFormsModule,
    MatFormFieldModule,
    MatSelectModule,
    MatButtonModule,
    MatInputModule,
    MatRadioModule,
    MatIconModule
  ],
  providers: [
    {
      provide: MAT_DATE_LOCALE,
      useValue: 'es-CO'
    },
    {
      provide: DateAdapter,
      useClass: ColombianDateAdapter
    },
    {
      provide: MAT_DATE_FORMATS,
      useValue: COLOMBIAN_DATE_FORMATS
    }
  ],
  templateUrl: './erp-files.html'
})

export class ErpFiles implements OnInit {  
  
  private readonly solutionCenterService = inject(SolutionCenterService);
  private readonly responseModalService = inject(ResponseModalService);
  private readonly exportService = inject(InventoryExportService);
  readonly solutionCenters = signal<SolutionCenter[]>([]);
  private readonly formBuilder = inject(FormBuilder);

  readonly loadingCenters = signal(false);
  readonly exporting = signal(false);

  readonly form = this.formBuilder.group({
    date: this.formBuilder.control<Date | null>(null, { validators: [Validators.required] }),
    f410: this.formBuilder.nonNullable.control('', { validators: [ Validators.required, Validators.pattern(/^[0-9]{8}$/)] }),
    mode: this.formBuilder.nonNullable.control<ErpExportSelectionMode>('ALL'),
    solutionCenterIds: this.formBuilder.nonNullable.control<number[]>([])
  });

  ngOnInit(): void {
    this.loadSolutionCenters();
  }

  private loadSolutionCenters(): void {
    this.loadingCenters.set(true);
    this.solutionCenterService
      .getAllCenters()
      .pipe(
        finalize(() => this.loadingCenters.set(false))
      )
      .subscribe({
        next: response => {

          if (!response.isSuccess) {
            this.solutionCenters.set([]);
            this.responseModalService.show('error', 'Error al consultar centros', response.message || 'No fue posible cargar los centros de solución.');
            return;
          }

          const centers = (response.result ?? [])
            .filter(center => center.isActive)
            .sort((a, b) => a.solutionCenterCode.localeCompare(b.solutionCenterCode));

          this.solutionCenters.set(centers);
        },

        error: error => {
          this.solutionCenters.set([]);
          this.responseModalService.show('error', 'Error al consultar centros', this.getErrorMessage(error));
        }
      });
  }

  async exportPlanes(): Promise<void> {

    if (this.exporting()) {
      return;
    }

    const { date, f410, mode, solutionCenterIds } = this.form.getRawValue();

    if (!(date instanceof Date) || Number.isNaN(date.getTime()) || this.form.controls.date.invalid) {
      this.responseModalService.show('warning', 'Fecha inválida', 'Debes ingresar una fecha válida en formato DD/MM/AAAA.');
      return;
    }

    if (!/^[0-9]{8}$/.test(f410)) {
      this.form.controls.f410.markAsTouched();
      this.responseModalService.show('warning', 'Consecutivo F410 inválido', 'Debes ingresar un consecutivo F410 de exactamente 8 dígitos numéricos.');
      return;
    }

    const formattedDate = this.formatDate(date);

    if (mode === 'SELECTED' && solutionCenterIds.length === 0) {
      this.responseModalService.show('warning', 'Centros requeridos', 'Selecciona al menos un centro de solución.');
      return;
    }

    const ids = mode === 'ALL' ? [] : solutionCenterIds;

    this.exporting.set(true);

    try {
      const response = await firstValueFrom(this.exportService.getSiesa(formattedDate, ids));

      if (!response.isSuccess || !response.result) {
        throw new Error(response.message || 'No fue posible consultar la información SIESA.');
      }

      if (mode === 'SELECTED') {

        const receivedIds = new Set(response.result.solutionCenters.map(center => center.solutionCenterId));
        const missingIds = ids.filter(id => !receivedIds.has(id));

        if (missingIds.length > 0) {
          throw new Error('No hay inventarios disponibles para todos los ' + 'centros seleccionados. IDs sin datos: ' + missingIds.join(', '));
        }
      }

      const files = this.exportService.buildFiles(response.result, f410);
      const forceZip = mode === 'ALL' || ids.length > 1;

      await this.exportService.downloadFiles(files, formattedDate, forceZip);

      this.responseModalService.show('success', 'Planos generados', `Se prepararon ${files.length} archivo(s) TXT ` + `para la descarga.`);

    } catch (error) {

      const message = error instanceof HttpErrorResponse ? this.getErrorMessage(error) : error instanceof Error ? error.message : 'Ocurrió un error al generar los planos SIESA.';

      this.responseModalService.show('error', 'Error al generar planos', message);
    } finally {
      this.exporting.set(false);
    }
  }

  private formatDate(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  private getErrorMessage(error: unknown): string {

    if (!(error instanceof HttpErrorResponse)) {
      return 'Ocurrió un error de comunicación con el servidor.';
    }

    if (error.status === 0) {
      return 'No fue posible comunicarse con el servidor.';
    }

    return error.error?.message || 'Ocurrió un error al consultar los datos.';
  }
}