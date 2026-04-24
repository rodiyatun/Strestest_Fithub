import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

// ─── Custom Metrics ───────────────────────────────────────────────────────────
const signupSuccess  = new Counter('signup_success');
const signupFailed   = new Counter('signup_failed');
const applySuccess   = new Counter('apply_success');
const applyFailed    = new Counter('apply_failed');
const errorRate      = new Rate('error_rate');
const signupTrend    = new Trend('signup_response_ms');
const applyTrend     = new Trend('apply_response_ms');

// ─── Kalkulasi Skenario ───────────────────────────────────────────────────────
// Asumsi: 3000–4000 kandidat/bulan
// Hari kerja       : ~22 hari/bulan//Takeout karena kandidat tdk ada batasan hari libur= 30 hari
// Kandidat/hari    : ~3500 / 30 = ~117 kandidat/hari
// Jam aktif        : 8 jam/hari/24 Jam
// Normal rate      : 160 / (8 * 3600) ≈ 0.006 req/s → ~1 req per 3 menit/ 117/ (24*3600) ≈ 0.00135 req/s → ~1 req per 12 menit
// Peak (10x normal): ~0.06 req/s → ~1 req per 17 detik
// Stress (3x peak) : ~0.18 req/s → simulasi lonjakan event/walk-in

export const options = {
  scenarios: {

    // Skenario 1: Normal Load — kondisi harian biasa
    normal_load_dev: {
  executor: 'constant-arrival-rate',
  rate: 1,
  timeUnit: '10s',
  duration: '1m',
  preAllocatedVUs: 5,
  maxVUs: 10,
  tags: { scenario: 'normal_dev' },
},

    // Skenario 2: Peak Load — jam sibuk (pagi, buka lowongan baru)
    peak_load: {
      executor: 'ramping-arrival-rate',
      startRate: 2,
      timeUnit: '1s',
      stages: [
        { target: 2,  duration: '30s' },
        { target: 3, duration: '1m'  },
        { target: 2,  duration: '30s' },
        { target: 1,  duration: '30s' },
      ],
      preAllocatedVUs: 5,
      maxVUs: 10,
      startTime: '1m30s',
      tags: { scenario: 'peak' },
    },

    // Skenario 3: Stress Test — lonjakan ekstrem (event walk-in, job fair)
    stress_test: {
      executor: 'ramping-arrival-rate',
      startRate: 1,
      timeUnit: '3s', 
      stages: [
        { target: 2,  duration: '30s' },
        { target: 3,  duration: '1m'  },
        { target: 2, duration: '30s'  },
        { target: 1,  duration: '30s' },
        
      ],
      preAllocatedVUs:5,
      maxVUs:10,
      startTime: '4m',
      tags: { scenario: 'stress' },
    },

  },

  thresholds: {
    http_req_duration:   ['p(95)<3000'],
    http_req_failed:     ['rate<0.05'],
    error_rate:          ['rate<0.05'],
    signup_response_ms:  ['p(95)<3000'],
    apply_response_ms:   ['p(95)<2000'],
  },
};

const BASE_URL = 'https://dev-fithub.jobseeker.software';

const HEADERS = {
  'X-API-KEY': 'FIT-HUB-2026-SECRET',
};

// Basic auth credentials
const AUTH = {
  username: 'jscompany',
  password: 'JsCompany!2025',
};

// ─── Generate Data Kandidat Unik per VU ──────────────────────────────────────
function generateCandidate() {
  const ts     = Date.now();
  const rand   = Math.floor(Math.random() * 99999);
  const uid    = `${ts}_${rand}`;

  return {
    full_name:                     `stresstest ${uid}`,
    email:                         `stresstest_${uid}@yopmail.com`,
    phone:                         `0872141${String(rand).padStart(5, '0')}`,
    gender:                        'Male',
    date_of_birth:                 '2003-01-09',
    ktp_city_id:                   '1002',
    home_address:                  'Jl. Surabaya',
    religion_id:                   '2',
    marital_status_id:             '1',
    is_exp:                        '1',

    // Pengalaman kerja
    'kerja[company_name][0]':      'Galaxy Gym',
    'kerja[company_address][0]':   'Jl. Simpang Sulfat',
    'kerja[company_industry][0]':  '100',
    'kerja[job_type_id][0]':       '4',
    'kerja[position][0]':          'PT',
    'kerja[work_start_year][0]':   '2023',
    'kerja[work_end_year][0]':     '2025',
    'kerja[last_drawn_salary][0]': '8000000',

    // Preferensi & skill
    is_ever_industry_gym:          '1',
    sales_is_ever:                 '1',
    pt_is_ever:                    '1',
    cs_is_ever:                    '2',
    is_gym_exp:                    '1',
    exercise_freq_week:            '2-3 kali',
    skills:                        'Critical thinking',

    // Pendidikan
    reg_educ_type:                 '22',
    reg_educ_institute:            '2244',
    major:                         '10',
    gpa:                           '3.89',

    // Vacancy & penempatan
    vacancy_id:                    '328546',
    'location_reference[]':        '3',
    location_placement_walkin:     'FIT HUB Blok M',
    plan_penempatan:               '1',
    is_join_soon:                  '1',

    // Portfolio & referensi
    porto_link:                    'https://google.com',
    ref_name:                      'Risky',
    ref_email:                     `risky_${uid}@yopmail.com`,
    ref_position:                  'Manager',
    ref_placement:                 'Club',
    ref_club:                      'FIT HUB Pluit',
  };
}

// ─── Step 1: Signup ───────────────────────────────────────────────────────────
function doSignup(candidate) {
  const formData = Object.assign({}, candidate, {
    resume: http.file(
      new Uint8Array([37, 80, 68, 70]).buffer, // dummy PDF header bytes
      'resume_dummy.pdf',
      'application/pdf'
    ),
  });

  const res = http.post(
    `${BASE_URL}/api/signup_apply`,
    formData,
    {
      headers: HEADERS,
      auth: 'basic',
      username: AUTH.username,
      password: AUTH.password,
      timeout: '30s',
    }
  );

  signupTrend.add(res.timings.duration);

  let candidateId = null;
  let isSuccess   = false;

  try {
    const body = JSON.parse(res.body);
    // API return "register_success" di field message meski error:true
    isSuccess   = body.message === 'register_success' || body.status === 'success';
    candidateId = body.data?.candidate_id || body.candidate_id || null;
  } catch { /* body bukan JSON */ }

  check(res, {
    '[signup] status 200':     (r) => r.status === 200,
    '[signup] response < 3s':  (r) => r.timings.duration < 3000,
    '[signup] body not empty': (r) => r.body && r.body.length > 0,
    '[signup] registered':     ()  => isSuccess,
  });

  if (isSuccess) {
    signupSuccess.add(1);
    errorRate.add(0);
    return candidateId;
  } else {
    signupFailed.add(1);
    errorRate.add(1);
    console.error(`[SIGNUP FAIL] VU:${__VU} | Status:${res.status} | ${res.body?.substring(0, 200)}`);
    return null;
  }
}

// ─── Step 2: Apply to Vacancy ─────────────────────────────────────────────────
function doApply(candidateId, vacancyId) {
  const res = http.post(
    `${BASE_URL}/api/process_apply`,
    { candidate_id: String(candidateId), vacancy_id: String(vacancyId) },
    {
      headers: HEADERS,
      auth: 'basic',
      username: AUTH.username,
      password: AUTH.password,
      timeout: '30s',
    }
  );

  applyTrend.add(res.timings.duration);

  let isApplySuccess = false;

  try {
    const body = JSON.parse(res.body);
    // Sama seperti signup — API pakai message field, bukan status field
    isApplySuccess = body.message === 'apply_success'
      || body.status === 'success'
      || body.error === false
      || (body.data && res.status === 200);
  } catch { /* body bukan JSON */ }

  const ok = check(res, {
    '[apply] status 200':      (r) => r.status === 200,
    '[apply] response < 2s':   (r) => r.timings.duration < 2000,
    '[apply] body not empty':  (r) => r.body && r.body.length > 0,
    '[apply] status success':  ()  => isApplySuccess,
  });

  if (ok) {
    applySuccess.add(1);
  } else {
    applyFailed.add(1);
    console.error(`[APPLY FAIL] VU:${__VU} | CandidateID:${candidateId} | Status:${res.status} | ${res.body?.substring(0, 300)}`);
  }
}

// ─── Main Flow ────────────────────────────────────────────────────────────────
export default function () {
  const candidate = generateCandidate();

  // signup_apply sudah include register + apply dalam 1 request
  // tidak perlu hit /api/process_apply terpisah
  doSignup(candidate);

  // Jeda realistis setelah selesai
  sleep(Math.random() * 3 + 1);
}

// ─── Summary Report ───────────────────────────────────────────────────────────
export function handleSummary(data) {
  const m = data.metrics;

  const report = {
    timestamp:          new Date().toISOString(),
    total_requests:     m.http_reqs?.values?.count ?? 0,

    signup: {
      success:          m.signup_success?.values?.count ?? 0,
      failed:           m.signup_failed?.values?.count ?? 0,
      avg_ms:           m.signup_response_ms?.values?.avg?.toFixed(2) ?? '-',
      p95_ms:           m.signup_response_ms?.values?.['p(95)']?.toFixed(2) ?? '-',
    },

    apply: {
      success:          m.apply_success?.values?.count ?? 0,
      failed:           m.apply_failed?.values?.count ?? 0,
      avg_ms:           m.apply_response_ms?.values?.avg?.toFixed(2) ?? '-',
      p95_ms:           m.apply_response_ms?.values?.['p(95)']?.toFixed(2) ?? '-',
    },

    overall: {
      error_rate_pct:   (((m.http_req_failed?.values?.rate ?? 0) * 100).toFixed(2)) + '%',
      p95_duration_ms:  m.http_req_duration?.values?.['p(95)']?.toFixed(2) ?? '-',
      p99_duration_ms:  m.http_req_duration?.values?.['p(99)']?.toFixed(2) ?? '-',
      max_duration_ms:  m.http_req_duration?.values?.max?.toFixed(2) ?? '-',
    },
  };

  console.log('\n========== STRESS TEST SUMMARY ==========');
  console.log(JSON.stringify(report, null, 2));
  console.log('==========================================\n');

  return {
    'stdout':               JSON.stringify(report, null, 2),
    'summary_report.json':  JSON.stringify(report, null, 2),
  };
}
