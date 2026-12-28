import pg from 'pg';
import { readFileSync } from 'node:fs';
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
export const q = async <T = any>(text: string, values: unknown[] = []) => (await pool.query(text, values)).rows as T[];
export const migrate = () => pool.query(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
