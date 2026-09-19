import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Role, AttendanceStatus, ExpenseType } from '@prisma/client';
import { McpService } from './mcp.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { WorkService } from '../work/work.service';
import { AttendanceService } from '../attendance/attendance.service';
import { ExportsService } from '../exports/exports.service';
import { FinanceService } from '../finance/finance.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { EntityResolver } from './common/entity-resolver';
import { parseDateExpression, parseDateRangeExpression } from './common/date-parser';
import { IdempotencyManager } from './common/idempotency';
import { McpErrorHandler } from './common/error-handler';
import { AuthenticatedUser, McpRequestContext } from './types/mcp-context';

describe('StitchHub MCP Layer (Complete Test Suite)', () => {
  let mcpService: McpService;
  let mockPrisma: any;
  let mockUsersService: any;
  let mockWorkService: any;
  let mockAttendanceService: any;
  let mockExportsService: any;
  let mockFinanceService: any;
  let mockAnalyticsService: any;

  const ownerUser: AuthenticatedUser = {
    id: 1,
    name: 'Admin User',
    email: 'admin@stitchhub.com',
    role: Role.OWNER,
  };

  const workerUser: AuthenticatedUser = {
    id: 2,
    name: 'John Doe',
    email: 'worker1@stitchhub.com',
    role: Role.WORKER,
  };

  const ownerContext: McpRequestContext = { user: ownerUser, source: 'http' };
  const workerContext: McpRequestContext = { user: workerUser, source: 'http' };

  beforeEach(async () => {
    mockPrisma = {
      user: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      company: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
      },
      workDescription: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
      },
      expense: {
        findMany: jest.fn(),
      },
      $queryRaw: jest.fn().mockResolvedValue([{ 1: 1 }]),
    };

    mockUsersService = {
      findAll: jest.fn().mockResolvedValue([ownerUser, workerUser]),
      findById: jest.fn().mockResolvedValue(ownerUser),
      getStatistics: jest.fn().mockResolvedValue({ totalUsers: 2, byRole: [{ role: 'OWNER', count: 1 }, { role: 'WORKER', count: 1 }] }),
      getWorkerDetails: jest.fn().mockResolvedValue({ id: 2, name: 'John Doe', monthlySalary: 500, remainingSalary: 250 }),
      create: jest.fn().mockResolvedValue({ id: 3, name: 'Jane Worker', email: 'jane@test.com', role: Role.WORKER }),
      update: jest.fn().mockResolvedValue({ id: 2, name: 'John Updated', email: 'worker1@stitchhub.com', role: Role.WORKER }),
      delete: jest.fn().mockResolvedValue({ message: 'User deleted' }),
      createSalaryPayment: jest.fn().mockResolvedValue({ id: 10, amount: 250, date: new Date() }),
      getSalaryPayments: jest.fn().mockResolvedValue([{ id: 10, amount: 250 }]),
      deleteSalaryPayment: jest.fn().mockResolvedValue({ message: 'Deleted' }),
    };

    mockWorkService = {
      getAllDescriptions: jest.fn().mockResolvedValue([{ id: 1, text: 'Collar Stitching', pricePerUnit: 5.0 }]),
      createDescription: jest.fn().mockResolvedValue({ id: 2, text: 'Hemming', pricePerUnit: 3.5 }),
      createWork: jest.fn().mockResolvedValue({ id: 50, quantity: 20, pricePerUnit: 5.0, totalAmount: 100 }),
      getMyWork: jest.fn().mockResolvedValue([{ id: 50, quantity: 20, totalAmount: 100 }]),
      getAllWork: jest.fn().mockResolvedValue([{ id: 50, quantity: 20, totalAmount: 100, descriptionId: 1 }]),
      getWorkById: jest.fn().mockResolvedValue({ id: 50, quantity: 20, totalAmount: 100 }),
      updateWork: jest.fn().mockResolvedValue({ id: 50, quantity: 25, totalAmount: 125 }),
      deleteWork: jest.fn().mockResolvedValue({ message: 'Work deleted' }),
      getWorkStatistics: jest.fn().mockResolvedValue({ totalPieces: 100, totalAmount: 500 }),
    };

    mockAttendanceService = {
      getAttendanceByDate: jest.fn().mockResolvedValue({
        date: '2026-09-18',
        records: [],
        summary: { total: 5, present: 4, absent: 1, halfDay: 0, leave: 0 },
      }),
      getAttendanceRange: jest.fn().mockResolvedValue([{ id: 1, date: new Date(), status: 'PRESENT' }]),
      getAttendanceSummary: jest.fn().mockResolvedValue({
        dateRange: { from: '2026-09-01', to: '2026-09-18' },
        summary: { totalDays: 18, presentDays: 16, attendanceRate: 90 },
      }),
      getAllAttendanceReport: jest.fn().mockResolvedValue([]),
      getAttendanceForUser: jest.fn().mockResolvedValue(null),
      createAttendance: jest.fn().mockResolvedValue({ id: 1, status: AttendanceStatus.PRESENT }),
      updateAttendanceStatus: jest.fn().mockResolvedValue({ id: 1, status: AttendanceStatus.PRESENT }),
    };

    mockExportsService = {
      getCompanies: jest.fn().mockResolvedValue([{ id: 1, name: 'Zara', _count: { exports: 5 } }]),
      createCompany: jest.fn().mockResolvedValue({ id: 2, name: 'H&M' }),
      updateCompany: jest.fn().mockResolvedValue({ id: 1, name: 'Zara International' }),
      deleteCompany: jest.fn().mockResolvedValue({ message: 'Company deleted' }),
      createExport: jest.fn().mockResolvedValue({ id: 10, quantity: 100, totalAmount: 1500 }),
      getAllExports: jest.fn().mockResolvedValue([{ id: 10, quantity: 100, totalAmount: 1500 }]),
      getExportById: jest.fn().mockResolvedValue({ id: 10, quantity: 100, totalAmount: 1500 }),
      updateExport: jest.fn().mockResolvedValue({ id: 10, quantity: 120, totalAmount: 1800 }),
      deleteExport: jest.fn().mockResolvedValue({ message: 'Export deleted' }),
      getStatistics: jest.fn().mockResolvedValue({ totalQuantity: 100, totalRevenue: 1500 }),
    };

    mockFinanceService = {
      create: jest.fn().mockResolvedValue({ id: 1, type: ExpenseType.COMPANY, category: 'Thread', amount: 50 }),
      findAll: jest.fn().mockResolvedValue([{ id: 1, category: 'Thread', amount: 50 }]),
      findById: jest.fn().mockResolvedValue({ id: 1, category: 'Thread', amount: 50 }),
      update: jest.fn().mockResolvedValue({ id: 1, category: 'Thread', amount: 60 }),
      delete: jest.fn().mockResolvedValue({ message: 'Expense deleted' }),
      getStatistics: jest.fn().mockResolvedValue({ totalAmount: 500, count: 5 }),
      getCategories: jest.fn().mockResolvedValue(['Thread', 'Rent', 'Electricity']),
    };

    mockAnalyticsService = {
      getFinancialOverview: jest.fn().mockResolvedValue({
        revenue: { total: 10000, exports: 10000, other: 0 },
        expenses: { total: 4000, salary: 2500, operating: 1500, materials: 0, home: 0 },
        profit: { gross: 10000, operating: 8500, net: 6000 },
        profitMargin: 60,
      }),
      getProfitMarginAnalysis: jest.fn().mockResolvedValue({ gross: { amount: 6000, margin: 60 } }),
      getWorkerProductivity: jest.fn().mockResolvedValue([]),
      getSalaryAnalytics: jest.fn().mockResolvedValue({ total: { earned: 5000, paid: 4000 } }),
      getRevenueAnalytics: jest.fn().mockResolvedValue({ totalRevenue: 10000 }),
      getWorkerSalaryBreakdown: jest.fn().mockResolvedValue({ workerId: 2, totalEarned: 500 }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        McpService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: UsersService, useValue: mockUsersService },
        { provide: WorkService, useValue: mockWorkService },
        { provide: AttendanceService, useValue: mockAttendanceService },
        { provide: ExportsService, useValue: mockExportsService },
        { provide: FinanceService, useValue: mockFinanceService },
        { provide: AnalyticsService, useValue: mockAnalyticsService },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn().call((key: string) => {
              if (key === 'JWT_SECRET') return 'super_secret_stitchhub_key';
              if (key === 'MCP_DEFAULT_USER_EMAIL') return 'admin@stitchhub.com';
              return null;
            }),
          },
        },
        {
          provide: JwtService,
          useValue: {
            verify: jest.fn().mockReturnValue({ sub: 1, email: 'admin@stitchhub.com', role: Role.OWNER }),
          },
        },
      ],
    }).compile();

    mcpService = module.get<McpService>(McpService);
  });

  describe('1. Discovery & Schemas', () => {
    it('should register all 45 tools with valid schemas', () => {
      const tools = mcpService.getToolsList();
      expect(tools.length).toBe(45);
      for (const t of tools) {
        expect(t.name).toBeDefined();
        expect(t.description.length).toBeGreaterThan(10);
        expect(t.inputSchema.type).toBe('object');
        expect(t.inputSchema.$schema).toBeUndefined();
      }
    });

    it('should register all 6 read-only resources', () => {
      const resources = mcpService.getResourcesList();
      expect(resources.length).toBe(6);
      expect(resources.map((r) => r.uri)).toEqual(
        expect.arrayContaining([
          'stitchhub://system/status',
          'stitchhub://users/workers',
          'stitchhub://work/descriptions',
          'stitchhub://exports/companies',
          'stitchhub://finance/categories',
          'stitchhub://analytics/overview',
        ]),
      );
    });
  });

  describe('2. Natural Language Date Parser', () => {
    it('should parse natural dates: today, yesterday, tomorrow, ISO', () => {
      const today = parseDateExpression('today');
      const yesterday = parseDateExpression('yesterday');
      const tomorrow = parseDateExpression('tomorrow');
      const iso = parseDateExpression('2026-07-20');

      expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(yesterday).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(tomorrow).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(iso).toBe('2026-07-20');
    });

    it('should parse date ranges: this month, last month, past 7 days', () => {
      const thisMonth = parseDateRangeExpression('this month');
      expect(thisMonth.startDate).toMatch(/-01$/);
      expect(thisMonth.endDate).toBeDefined();

      const past7Days = parseDateRangeExpression('past 7 days');
      expect(past7Days.startDate).toBeDefined();
      expect(past7Days.endDate).toBeDefined();
    });
  });

  describe('3. Entity Resolution', () => {
    let resolver: EntityResolver;

    beforeEach(() => {
      resolver = new EntityResolver(mockPrisma);
    });

    it('should resolve worker by ID or email', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce(workerUser);
      const resById = await resolver.resolveWorker(2);
      expect(resById.entity).toEqual(workerUser);

      mockPrisma.user.findUnique.mockResolvedValueOnce(workerUser);
      const resByEmail = await resolver.resolveWorker('worker1@stitchhub.com');
      expect(resByEmail.entity).toEqual(workerUser);
    });

    it('should handle ambiguous matches when multiple workers match', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce(null);
      mockPrisma.user.findMany.mockResolvedValueOnce([
        { id: 2, name: 'John Doe', email: 'john@stitchhub.com', role: Role.WORKER },
        { id: 3, name: 'John Smith', email: 'johns@stitchhub.com', role: Role.WORKER },
      ]);

      const res = await resolver.resolveWorker('John');
      expect(res.ambiguous).toBe(true);
      expect(res.matches).toHaveLength(2);
    });

    it('should return notFound when entity does not exist', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce(null);
      mockPrisma.user.findMany.mockResolvedValueOnce([]);

      const res = await resolver.resolveWorker('Unknown');
      expect(res.notFound).toBe(true);
    });
  });

  describe('4. Role-Based Authorization Enforcement', () => {
    it('should deny WORKER from accessing OWNER tools', async () => {
      const res = await mcpService.executeTool('create_worker', {
        name: 'New Worker',
        email: 'new@worker.com',
        password: 'password123',
      }, workerContext);

      expect(res.isError).toBe(true);
      const body = JSON.parse(res.content[0].text);
      expect(body.error.message).toContain('Permission denied');
    });

    it('should allow WORKER to access own work history', async () => {
      const res = await mcpService.executeTool('get_work_records', {}, workerContext);
      expect(res.isError).toBeFalsy();
      const body = JSON.parse(res.content[0].text);
      expect(body.success).toBe(true);
      expect(mockWorkService.getMyWork).toHaveBeenCalledWith(2, undefined, undefined);
    });
  });

  describe('5. High-Risk Destructive Operations & Confirmation', () => {
    it('should require confirm: true for delete_worker', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({ id: 2, name: 'Worker To Delete' });

      const res = await mcpService.executeTool('delete_worker', {
        worker: 2,
        confirm: false,
      }, ownerContext);

      const body = JSON.parse(res.content[0].text);
      expect(body.needsConfirmation).toBe(true);
      expect(body.confirmationDetails.action).toBe('DELETE_WORKER');
      expect(mockUsersService.delete).not.toHaveBeenCalled();
    });

    it('should execute delete_worker when confirm: true', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({ id: 2, name: 'Worker To Delete' });

      const res = await mcpService.executeTool('delete_worker', {
        worker: 2,
        confirm: true,
      }, ownerContext);

      const body = JSON.parse(res.content[0].text);
      expect(body.success).toBe(true);
      expect(mockUsersService.delete).toHaveBeenCalledWith(2);
    });

    it('should require confirm: true for delete_company', async () => {
      mockPrisma.company.findUnique.mockResolvedValueOnce({ id: 1, name: 'Company To Delete' });

      const res = await mcpService.executeTool('delete_company', {
        company: 1,
        confirm: false,
      }, ownerContext);

      const body = JSON.parse(res.content[0].text);
      expect(body.needsConfirmation).toBe(true);
      expect(mockExportsService.deleteCompany).not.toHaveBeenCalled();
    });

    it('should require confirm: true for delete_export', async () => {
      const res = await mcpService.executeTool('delete_export', {
        id: 10,
        confirm: false,
      }, ownerContext);

      const body = JSON.parse(res.content[0].text);
      expect(body.needsConfirmation).toBe(true);
      expect(mockExportsService.deleteExport).not.toHaveBeenCalled();
    });

    it('should require confirm: true for delete_expense', async () => {
      const res = await mcpService.executeTool('delete_expense', {
        id: 1,
        confirm: false,
      }, ownerContext);

      const body = JSON.parse(res.content[0].text);
      expect(body.needsConfirmation).toBe(true);
      expect(mockFinanceService.delete).not.toHaveBeenCalled();
    });
  });

  describe('6. Idempotency & Duplicate Protection', () => {
    it('should return cached result on duplicate idempotencyKey', async () => {
      const idempotencyKey = 'voice-retry-key-' + Date.now();

      const res1 = await mcpService.executeTool('create_worker', {
        name: 'Voice Worker',
        email: 'voice@test.com',
        password: 'password123',
        idempotencyKey,
      }, ownerContext);

      expect(mockUsersService.create).toHaveBeenCalledTimes(1);

      // Call again with same idempotency key
      const res2 = await mcpService.executeTool('create_worker', {
        name: 'Voice Worker',
        email: 'voice@test.com',
        password: 'password123',
        idempotencyKey,
      }, ownerContext);

      // Service should NOT have been called a second time
      expect(mockUsersService.create).toHaveBeenCalledTimes(1);
      const body2 = JSON.parse(res2.content[0].text);
      expect(body2.success).toBe(true);
    });
  });

  describe('7. Error Handling & Sanitization', () => {
    it('should sanitize raw database errors without leaking queries or credentials', () => {
      const rawError = new Error('Database error in SELECT password_hash FROM users WHERE token="secret"');
      const sanitized = McpErrorHandler.handle(rawError);

      expect(sanitized.isError).toBe(true);
      const body = JSON.parse(sanitized.content[0].text);
      expect(body.error.code).toBe('DATABASE_ERROR');
      expect(body.error.message).not.toContain('password_hash');
      expect(body.error.message).not.toContain('secret');
    });

    it('should validate inputs with Zod schemas and reject invalid inputs', async () => {
      const res = await mcpService.executeTool('record_expense', {
        type: 'COMPANY',
        // missing required category and amount
      }, ownerContext);

      expect(res.isError).toBe(true);
      const body = JSON.parse(res.content[0].text);
      expect(body.error.message).toContain('Invalid arguments');
    });
  });

  describe('8. Successful Read & Reporting Tools', () => {
    it('should execute get_financial_overview successfully', async () => {
      const res = await mcpService.executeTool('get_financial_overview', { dateRange: 'this month' }, ownerContext);
      expect(res.isError).toBeFalsy();
      const body = JSON.parse(res.content[0].text);
      expect(body.success).toBe(true);
      expect(body.data.revenue.total).toBe(10000);
      expect(body.data.profit.net).toBe(6000);
    });

    it('should execute get_daily_attendance successfully', async () => {
      const res = await mcpService.executeTool('get_daily_attendance', { date: 'today' }, ownerContext);
      expect(res.isError).toBeFalsy();
      const body = JSON.parse(res.content[0].text);
      expect(body.success).toBe(true);
      expect(body.data.summary.present).toBe(4);
    });

    it('should execute list_companies successfully', async () => {
      const res = await mcpService.executeTool('list_companies', {}, ownerContext);
      expect(res.isError).toBeFalsy();
      const body = JSON.parse(res.content[0].text);
      expect(body.success).toBe(true);
      expect(body.data).toHaveLength(1);
    });
  });

  describe('9. Read-Only Resources', () => {
    it('should read system status resource', async () => {
      const res = await mcpService.readResource('stitchhub://system/status', ownerContext);
      const data = JSON.parse(res.contents[0].text);
      expect(data.name).toBe('StitchHub Server');
      expect(data.status).toBe('HEALTHY');
      expect(data.database).toBe('CONNECTED');
    });

    it('should read worker roster resource', async () => {
      mockPrisma.user.findMany.mockResolvedValueOnce([ownerUser, workerUser]);
      const res = await mcpService.readResource('stitchhub://users/workers', ownerContext);
      const workers = JSON.parse(res.contents[0].text);
      expect(workers).toHaveLength(2);
    });
  });
});
