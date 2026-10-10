import axios from 'axios';

const api = axios.create({ baseURL: '/api' });

export default api;

// ---- types ----
export interface MicroService { id: number; service_id: number; name: string; repo_url: string }
export interface Service { id: number; name: string; created_at: string; microServices: MicroService[] }
export interface VerificationScript { id: number; service_id: number; release_id: number; filename: string; filepath: string; uploaded_at: string }
export interface BVersion { id: number; iteration_id: number; version: string; zhuan_ce_time?: string | null }
export interface Iteration { id: number; release_id: number | null; code: string; start_date: string; end_date: string; bVersions: BVersion[] }
export interface Release { id: number; service_id: number; name: string; created_at: string; iterations: Iteration[] }
export interface Item {
  id: number; type: 'demand' | 'bug'; code: string; description: string;
  service_id: number | null; release_id: number | null; iteration_id: number | null; b_version_id: number | null;
  service_name: string | null; release_name: string | null; iteration_code: string | null; b_version: string | null;
  zhuan_ce_status: 'not_started' | 'in_progress' | 'done' | 'rejected';
  zhuan_ce_status_text: string;
  case_count: number; approved_count: number;
}
export interface TestCase {
  id: number; item_id: number; filename: string; review_status: 'pending' | 'approved' | 'rejected';
  execution_status: 'not_executed' | 'running' | 'passed' | 'failed';
  executed_at: string | null; result_json: string | null; uploaded_at: string;
}
export interface Execution {
  id: number; case_id: number; status: 'queued' | 'running' | 'success' | 'failed';
  log_text: string | null; result_json: string | null;
  started_at: string | null; finished_at: string | null; created_at: string;
  case_filename?: string; item_code?: string; item_type?: string;
}
