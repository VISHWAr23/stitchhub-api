import { PrismaService } from '../../prisma/prisma.service';

export interface ResolutionResult<T> {
  entity?: T;
  ambiguous?: boolean;
  notFound?: boolean;
  matches?: Array<{ id: number; name: string; details?: string }>;
  message?: string;
}

export class EntityResolver {
  constructor(private prisma: PrismaService) {}

  /**
   * Resolve a worker/user by ID, name, or email.
   * Prevents guessing when multiple candidates match.
   */
  async resolveWorker(identifier: number | string): Promise<ResolutionResult<any>> {
    if (typeof identifier === 'number' || !isNaN(Number(identifier))) {
      const id = Number(identifier);
      const user = await this.prisma.user.findUnique({
        where: { id },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          monthlySalary: true,
        },
      });

      if (user) {
        return { entity: user };
      }
      return { notFound: true, message: `No worker found with ID ${id}` };
    }

    const query = String(identifier).trim();
    if (!query) {
      return { notFound: true, message: 'Worker identifier cannot be empty' };
    }

    // Exact email match
    const exactUser = await this.prisma.user.findUnique({
      where: { email: query },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        monthlySalary: true,
      },
    });
    if (exactUser) {
      return { entity: exactUser };
    }

    // Search by name (case-insensitive)
    const matches = await this.prisma.user.findMany({
      where: {
        OR: [
          { name: { contains: query, mode: 'insensitive' } },
          { email: { contains: query, mode: 'insensitive' } },
        ],
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        monthlySalary: true,
      },
      take: 10,
    });

    if (matches.length === 0) {
      return { notFound: true, message: `No worker found matching "${query}"` };
    }

    if (matches.length === 1) {
      return { entity: matches[0] };
    }

    // Ambiguous: multiple matches found
    return {
      ambiguous: true,
      matches: matches.map((m) => ({
        id: m.id,
        name: m.name,
        details: `Email: ${m.email}, Role: ${m.role}${m.monthlySalary ? `, Salary: $${m.monthlySalary}` : ''}`,
      })),
      message: `Multiple workers match "${query}". Please specify the ID or full email.`,
    };
  }

  /**
   * Resolve a buyer/client company by ID or name.
   */
  async resolveCompany(identifier: number | string): Promise<ResolutionResult<any>> {
    if (typeof identifier === 'number' || !isNaN(Number(identifier))) {
      const id = Number(identifier);
      const company = await this.prisma.company.findUnique({
        where: { id },
        select: { id: true, name: true },
      });
      if (company) {
        return { entity: company };
      }
      return { notFound: true, message: `No company found with ID ${id}` };
    }

    const query = String(identifier).trim();
    if (!query) {
      return { notFound: true, message: 'Company identifier cannot be empty' };
    }

    // Exact match
    const exact = await this.prisma.company.findFirst({
      where: { name: { equals: query, mode: 'insensitive' } },
      select: { id: true, name: true },
    });
    if (exact) {
      return { entity: exact };
    }

    // Partial search
    const matches = await this.prisma.company.findMany({
      where: { name: { contains: query, mode: 'insensitive' } },
      select: { id: true, name: true },
      take: 10,
    });

    if (matches.length === 0) {
      return { notFound: true, message: `No company found matching "${query}"` };
    }

    if (matches.length === 1) {
      return { entity: matches[0] };
    }

    return {
      ambiguous: true,
      matches: matches.map((c) => ({
        id: c.id,
        name: c.name,
      })),
      message: `Multiple companies match "${query}". Please specify the ID or exact name.`,
    };
  }

  /**
   * Resolve a work description by ID or text.
   */
  async resolveWorkDescription(identifier: number | string): Promise<ResolutionResult<any>> {
    if (typeof identifier === 'number' || !isNaN(Number(identifier))) {
      const id = Number(identifier);
      const desc = await this.prisma.workDescription.findUnique({
        where: { id },
        select: { id: true, text: true, pricePerUnit: true },
      });
      if (desc) {
        return { entity: desc };
      }
      return { notFound: true, message: `No work description found with ID ${id}` };
    }

    const query = String(identifier).trim();
    if (!query) {
      return { notFound: true, message: 'Description identifier cannot be empty' };
    }

    // Exact match
    const exact = await this.prisma.workDescription.findFirst({
      where: { text: { equals: query, mode: 'insensitive' } },
      select: { id: true, text: true, pricePerUnit: true },
    });
    if (exact) {
      return { entity: exact };
    }

    // Partial search
    const matches = await this.prisma.workDescription.findMany({
      where: { text: { contains: query, mode: 'insensitive' } },
      select: { id: true, text: true, pricePerUnit: true },
      take: 10,
    });

    if (matches.length === 0) {
      return { notFound: true, message: `No work description found matching "${query}"` };
    }

    if (matches.length === 1) {
      return { entity: matches[0] };
    }

    return {
      ambiguous: true,
      matches: matches.map((d) => ({
        id: d.id,
        name: d.text,
        details: d.pricePerUnit ? `Price: $${d.pricePerUnit}` : 'No price set',
      })),
      message: `Multiple work descriptions match "${query}". Please specify the ID or exact text.`,
    };
  }
}
