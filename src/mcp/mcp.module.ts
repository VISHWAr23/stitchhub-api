import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule } from '@nestjs/config';
import { McpController } from './mcp.controller';
import { McpService } from './mcp.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsersModule } from '../users/users.module';
import { WorkModule } from '../work/work.module';
import { AttendanceModule } from '../attendance/attendance.module';
import { ExportsModule } from '../exports/exports.module';
import { FinanceModule } from '../finance/finance.module';
import { AnalyticsModule } from '../analytics/analytics.module';

@Module({
  imports: [
    ConfigModule,
    JwtModule.register({
      secret: process.env.JWT_SECRET || 'super_secret_stitchhub_key',
      signOptions: { expiresIn: '1d' },
    }),
    UsersModule,
    WorkModule,
    AttendanceModule,
    ExportsModule,
    FinanceModule,
    AnalyticsModule,
  ],
  controllers: [McpController],
  providers: [McpService, PrismaService],
  exports: [McpService],
})
export class McpModule {}
