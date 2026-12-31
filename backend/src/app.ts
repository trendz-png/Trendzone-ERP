import 'reflect-metadata';
import { Module, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, HttpAdapterHost, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import helmet from 'helmet';
import { config } from './config';
import { AccessGuard } from './common/access';
import { DatabaseErrorFilter } from './common/errors';
import { AdminController } from './modules/admin';
import { AuthController } from './modules/auth';
import { BomController } from './modules/bom';
import { CustomersController, LeadsController } from './modules/crm';
import { DispatchController } from './modules/dispatch';
import { FinanceController } from './modules/finance';
import { FulfilmentController } from './modules/fulfilment';
import {
  AttendanceController, EmployeesController, LeaveController, PayrollController,
  PerformanceController, RecruitmentController, SelfServiceController, TasksController,
} from './modules/hrms';
import { InventoryController } from './modules/inventory';
import { MachinesController, WorkOrdersController } from './modules/manufacturing';
import { MastersController } from './modules/masters';
import {
  CmsController, CustomerPortalController, NotificationsAdminController,
  PortalAdminController, PublicSiteController, SupplierPortalController, SupportController,
} from './modules/phase6';
import { PurchaseOrdersController } from './modules/purchase-orders';
import { PurchasingController } from './modules/purchasing';
import { FinalQcController, QcChecklistsController } from './modules/quality';
import { QuotationsController } from './modules/quotations';
import { InspectionsController, ReceiptsController, SupplierReturnsController } from './modules/receiving';
import { SalesOrdersController } from './modules/sales-orders';
import { SupplierInvoicesController } from './modules/supplier-invoices';
import { SuppliersController } from './modules/suppliers';
import { WorkspaceController } from './modules/workspace';

@Module({
  imports: [
    ThrottlerModule.forRoot([{
      ttl: 60_000,
      limit: config.production ? 120 : 2000,
    }]),
  ],
  controllers: [
    AuthController, AdminController, MastersController, CustomersController, LeadsController,
    QuotationsController, SalesOrdersController, WorkspaceController,
    SuppliersController, BomController, FulfilmentController, PurchasingController,
    PurchaseOrdersController, ReceiptsController, InspectionsController,
    SupplierReturnsController, SupplierInvoicesController, InventoryController,
    MachinesController, WorkOrdersController, QcChecklistsController, FinalQcController,
    DispatchController, FinanceController,
    EmployeesController, AttendanceController, LeaveController, TasksController,
    PayrollController, PerformanceController, RecruitmentController, SelfServiceController,
    PublicSiteController, CmsController, PortalAdminController,
    CustomerPortalController, SupplierPortalController, SupportController, NotificationsAdminController,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
})
export class AppModule {}

export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error', 'warn'] });
  app.set('trust proxy', 1);
  app.use(helmet({
    contentSecurityPolicy: config.production
      ? { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } }
      : false,
    hsts: { maxAge: 31_536_000, includeSubDomains: true, preload: true },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'no-referrer' },
  }));
  app.setGlobalPrefix('api');
  app.enableCors({ origin: config.webOrigin, credentials: true });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new DatabaseErrorFilter(app.get(HttpAdapterHost).httpAdapter));
  app.disable('x-powered-by');
  if (!config.production) {
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('TrendzOne ERP API').setVersion('0.1').build());
    SwaggerModule.setup('api/docs', app, document);
  }
  return app;
}
