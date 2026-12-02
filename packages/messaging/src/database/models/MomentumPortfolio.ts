import {asc, eq} from 'drizzle-orm';
import {db} from '../initializeDatabase.js';
import {momentumPortfolios, type MomentumPortfolioRow, type NewMomentumPortfolioRow} from '../schema.js';

export type MomentumPortfolioAttributes = MomentumPortfolioRow;
export type MomentumPortfolioCreationAttributes = Omit<NewMomentumPortfolioRow, 'createdAt' | 'id'>;

export class MomentumPortfolio {
  static create(data: MomentumPortfolioCreationAttributes): MomentumPortfolioRow {
    return db.insert(momentumPortfolios).values(data).returning().get();
  }

  static findByPk(id: number): MomentumPortfolioRow | undefined {
    return db.select().from(momentumPortfolios).where(eq(momentumPortfolios.id, id)).get();
  }

  static findByUserId(userId: string): MomentumPortfolioRow[] {
    return db
      .select()
      .from(momentumPortfolios)
      .where(eq(momentumPortfolios.userId, userId))
      .orderBy(asc(momentumPortfolios.id))
      .all();
  }

  /** Every row the scheduler should act on. A disabled row stays readable but never trades. */
  static findAllEnabled(): MomentumPortfolioRow[] {
    return db
      .select()
      .from(momentumPortfolios)
      .where(eq(momentumPortfolios.enabled, true))
      .orderBy(asc(momentumPortfolios.id))
      .all();
  }

  /**
   * Records that a window has been traded. Written only after the orders went out, so a crash
   * between planning and placing leaves the window unmarked and the next tick tries again.
   */
  static markWindowTraded(id: number, lastWindow: string, lastRunAt: number): void {
    db.update(momentumPortfolios).set({lastRunAt, lastWindow}).where(eq(momentumPortfolios.id, id)).run();
  }

  static setEnabled(id: number, enabled: boolean): void {
    db.update(momentumPortfolios).set({enabled}).where(eq(momentumPortfolios.id, id)).run();
  }

  static destroy(id: number): void {
    db.delete(momentumPortfolios).where(eq(momentumPortfolios.id, id)).run();
  }
}
