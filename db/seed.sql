-- =============================================================================
-- Choshux AI Shift Scheduler - Seed Data (飲食店・スタッフ10名分テストデータ)
-- 対象期間: 2026-12-14 (月) 〜 2026-12-20 (日)
-- =============================================================================
PRAGMA foreign_keys = ON;

-- 既存テストデータをクリーンアップ（冪等実行用）
DELETE FROM shifts;
DELETE FROM shift_requests;
DELETE FROM staff;
DELETE FROM stores;

-- -----------------------------------------------------------------------------
-- 1. 店舗マスタ (stores)
-- -----------------------------------------------------------------------------
INSERT INTO stores (store_id, store_name, open_time, close_time, required_slots_json)
VALUES (
  'store_01',
  'ビストロ・チョシュクス 渋谷店',
  '10:00',
  '23:00',
  '{
    "mon": [
      {"start_time": "10:00", "end_time": "14:00", "label": "ランチ・仕込み", "required_count": 4, "required_skills": {"open_prep": 1, "kitchen": 2, "hall": 2, "register": 1}},
      {"start_time": "14:00", "end_time": "17:00", "label": "アイドルタイム", "required_count": 2, "required_skills": {"kitchen": 1, "hall": 1}},
      {"start_time": "17:00", "end_time": "23:00", "label": "ディナー・締め", "required_count": 5, "required_skills": {"leader": 1, "kitchen": 2, "hall": 2, "drink": 1, "close_work": 1}}
    ],
    "tue": [
      {"start_time": "10:00", "end_time": "14:00", "label": "ランチ・仕込み", "required_count": 4, "required_skills": {"open_prep": 1, "kitchen": 2, "hall": 2, "register": 1}},
      {"start_time": "14:00", "end_time": "17:00", "label": "アイドルタイム", "required_count": 2, "required_skills": {"kitchen": 1, "hall": 1}},
      {"start_time": "17:00", "end_time": "23:00", "label": "ディナー・締め", "required_count": 5, "required_skills": {"leader": 1, "kitchen": 2, "hall": 2, "drink": 1, "close_work": 1}}
    ],
    "wed": [
      {"start_time": "10:00", "end_time": "14:00", "label": "ランチ・仕込み", "required_count": 4, "required_skills": {"open_prep": 1, "kitchen": 2, "hall": 2, "register": 1}},
      {"start_time": "14:00", "end_time": "17:00", "label": "アイドルタイム", "required_count": 2, "required_skills": {"kitchen": 1, "hall": 1}},
      {"start_time": "17:00", "end_time": "23:00", "label": "ディナー・締め", "required_count": 5, "required_skills": {"leader": 1, "kitchen": 2, "hall": 2, "drink": 1, "close_work": 1}}
    ],
    "thu": [
      {"start_time": "10:00", "end_time": "14:00", "label": "ランチ・仕込み", "required_count": 4, "required_skills": {"open_prep": 1, "kitchen": 2, "hall": 2, "register": 1}},
      {"start_time": "14:00", "end_time": "17:00", "label": "アイドルタイム", "required_count": 2, "required_skills": {"kitchen": 1, "hall": 1}},
      {"start_time": "17:00", "end_time": "23:00", "label": "ディナー・締め", "required_count": 5, "required_skills": {"leader": 1, "kitchen": 2, "hall": 2, "drink": 1, "close_work": 1}}
    ],
    "fri": [
      {"start_time": "10:00", "end_time": "14:00", "label": "ランチ・仕込み", "required_count": 4, "required_skills": {"open_prep": 1, "kitchen": 2, "hall": 2, "register": 1}},
      {"start_time": "14:00", "end_time": "17:00", "label": "アイドルタイム", "required_count": 2, "required_skills": {"kitchen": 1, "hall": 1}},
      {"start_time": "17:00", "end_time": "23:00", "label": "金曜ディナー・締め", "required_count": 6, "required_skills": {"leader": 1, "kitchen": 2, "hall": 3, "drink": 1, "register": 1, "close_work": 2}}
    ],
    "sat": [
      {"start_time": "10:00", "end_time": "15:00", "label": "休日ランチ", "required_count": 5, "required_skills": {"open_prep": 1, "leader": 1, "kitchen": 2, "hall": 3, "register": 1}},
      {"start_time": "15:00", "end_time": "17:00", "label": "カフェタイム", "required_count": 3, "required_skills": {"kitchen": 1, "hall": 2, "drink": 1}},
      {"start_time": "17:00", "end_time": "23:00", "label": "休日ディナー・締め", "required_count": 6, "required_skills": {"leader": 1, "kitchen": 2, "hall": 3, "drink": 1, "register": 1, "close_work": 2}}
    ],
    "sun": [
      {"start_time": "10:00", "end_time": "15:00", "label": "休日ランチ", "required_count": 5, "required_skills": {"open_prep": 1, "leader": 1, "kitchen": 2, "hall": 3, "register": 1}},
      {"start_time": "15:00", "end_time": "17:00", "label": "カフェタイム", "required_count": 3, "required_skills": {"kitchen": 1, "hall": 2, "drink": 1}},
      {"start_time": "17:00", "end_time": "23:00", "label": "休日ディナー・締め", "required_count": 6, "required_skills": {"leader": 1, "kitchen": 2, "hall": 3, "drink": 1, "register": 1, "close_work": 2}}
    ]
  }'
);

-- -----------------------------------------------------------------------------
-- 2. スタッフマスタ (staff: 飲食店10名分)
-- -----------------------------------------------------------------------------
INSERT INTO staff (staff_id, store_id, display_name, access_token, role_skills_json, hourly_wage, max_hours_per_week, is_dependent) VALUES
  -- ベテラン・フルタイム・フリーター / パートリーダー層
  ('staff_01', 'store_01', '佐藤 健太',   'tok_s01_kenta_9a4f',  '["leader","kitchen","hall","register","open_prep","close_work"]', 1500, 40.0, 0),
  ('staff_02', 'store_01', '鈴木 大輔',   'tok_s02_daisuke_3b8e', '["leader","kitchen","open_prep","close_work"]',                   1450, 40.0, 0),
  ('staff_03', 'store_01', '高橋 美咲',   'tok_s03_misaki_7c1d',  '["leader","hall","drink","register","close_work"]',               1350, 35.0, 0),
  -- 昼メイン・扶養内パート層
  ('staff_04', 'store_01', '田中 裕子',   'tok_s04_yuko_5e2a',    '["hall","register","open_prep"]',                                 1220, 20.0, 1),
  ('staff_05', 'store_01', '伊藤 真由美', 'tok_s05_mayumi_8d6c',  '["kitchen","open_prep"]',                                         1250, 20.0, 1),
  -- 夜・土日メイン・学生アルバイト層
  ('staff_06', 'store_01', '渡辺 翔太',   'tok_s06_shota_2f9b',   '["hall","drink","register","close_work"]',                        1220, 24.0, 1),
  ('staff_07', 'store_01', '山本 陸',     'tok_s07_riku_4a7e',    '["kitchen","close_work"]',                                        1250, 24.0, 1),
  ('staff_08', 'store_01', '中村 彩花',   'tok_s08_ayaka_6c3f',   '["hall","drink","register"]',                                     1200, 20.0, 1),
  -- オールラウンダー Wワーク & 新人
  ('staff_09', 'store_01', '小林 拓海',   'tok_s09_takumi_1b5d',  '["hall","kitchen","drink","register","close_work"]',              1320, 25.0, 0),
  ('staff_10', 'store_01', '加藤 凛',     'tok_s10_rin_0e8a',     '["hall"]',                                                        1180, 16.0, 1);

-- -----------------------------------------------------------------------------
-- 3. スタッフ希望シフト (shift_requests: 2026-12-14 月 〜 2026-12-20 日)
-- -----------------------------------------------------------------------------
INSERT INTO shift_requests (request_id, store_id, staff_id, target_date, availability_type, available_start, available_end, raw_memo, parsed_constraints_json, is_submitted) VALUES
  -- staff_01 (佐藤 健太: フルタイムリーダー、水曜休み希望)
  ('req_s01_20261214', 'store_01', 'staff_01', '2026-12-14', 'available',   '10:00', '23:00', 'ランチからでもディナーからでも可。仕込み対応できます。', '{"earliest_start":"10:00","latest_end":"23:00","is_tentative":false}', 1),
  ('req_s01_20261215', 'store_01', 'staff_01', '2026-12-15', 'available',   '10:00', '23:00', NULL, NULL, 1),
  ('req_s01_20261216', 'store_01', 'staff_01', '2026-12-16', 'unavailable', NULL,    NULL,    '通院のため終日休み希望', '{"is_tentative":false,"notes":"終日不可"}', 1),
  ('req_s01_20261217', 'store_01', 'staff_01', '2026-12-17', 'available',   '10:00', '23:00', NULL, NULL, 1),
  ('req_s01_20261218', 'store_01', 'staff_01', '2026-12-18', 'partial',     '13:00', '23:00', '午前だけ私用あり。13時以降ならラストまで入れます。', '{"earliest_start":"13:00","latest_end":"23:00","is_tentative":false}', 1),
  ('req_s01_20261219', 'store_01', 'staff_01', '2026-12-19', 'available',   '10:00', '23:00', '土曜ピークフル対応可能です', NULL, 1),
  ('req_s01_20261220', 'store_01', 'staff_01', '2026-12-20', 'available',   '10:00', '22:00', '22時まででお願いします', '{"latest_end":"22:00","is_tentative":false}', 1),

  -- staff_02 (鈴木 大輔: キッチンチーフ、木曜休み希望)
  ('req_s02_20261214', 'store_01', 'staff_02', '2026-12-14', 'available',   '10:00', '22:00', '仕込み担当希望', '{"preferred_role":"open_prep","latest_end":"22:00"}', 1),
  ('req_s02_20261215', 'store_01', 'staff_02', '2026-12-15', 'available',   '10:00', '23:00', NULL, NULL, 1),
  ('req_s02_20261216', 'store_01', 'staff_02', '2026-12-16', 'available',   '10:00', '23:00', NULL, NULL, 1),
  ('req_s02_20261217', 'store_01', 'staff_02', '2026-12-17', 'unavailable', NULL,    NULL,    '固定休希望', NULL, 1),
  ('req_s02_20261218', 'store_01', 'staff_02', '2026-12-18', 'available',   '14:00', '23:00', 'ディナー仕込み〜締めまで入ります', NULL, 1),
  ('req_s02_20261219', 'store_01', 'staff_02', '2026-12-19', 'available',   '10:00', '23:00', NULL, NULL, 1),
  ('req_s02_20261220', 'store_01', 'staff_02', '2026-12-20', 'available',   '10:00', '23:00', NULL, NULL, 1),

  -- staff_03 (高橋 美咲: ホール・ドリンクリーダー、火曜休み希望)
  ('req_s03_20261214', 'store_01', 'staff_03', '2026-12-14', 'partial',     '15:00', '23:00', 'ディナー希望です', NULL, 1),
  ('req_s03_20261215', 'store_01', 'staff_03', '2026-12-15', 'unavailable', NULL,    NULL,    '友人と予定あり休み', NULL, 1),
  ('req_s03_20261216', 'store_01', 'staff_03', '2026-12-16', 'available',   '11:00', '23:00', NULL, NULL, 1),
  ('req_s03_20261217', 'store_01', 'staff_03', '2026-12-17', 'available',   '16:00', '23:00', NULL, NULL, 1),
  ('req_s03_20261218', 'store_01', 'staff_03', '2026-12-18', 'available',   '15:00', '23:00', '金曜ラストまでOK', NULL, 1),
  ('req_s03_20261219', 'store_01', 'staff_03', '2026-12-19', 'available',   '12:00', '23:00', NULL, NULL, 1),
  ('req_s03_20261220', 'store_01', 'staff_03', '2026-12-20', 'partial',     '12:00', '21:00', '21時には上がりたいです', '{"latest_end":"21:00","is_tentative":false}', 1),

  -- staff_04 (田中 裕子: ランチパート、扶養内・お迎え制約)
  ('req_s04_20261214', 'store_01', 'staff_04', '2026-12-14', 'partial',     '10:00', '15:00', '保育園のお迎えがあるので15:00厳守でお願いします', '{"earliest_start":"10:00","latest_end":"15:00","is_tentative":false}', 1),
  ('req_s04_20261215', 'store_01', 'staff_04', '2026-12-15', 'partial',     '10:00', '15:00', '15:00まで', NULL, 1),
  ('req_s04_20261216', 'store_01', 'staff_04', '2026-12-16', 'unavailable', NULL,    NULL,    '参観日のためお休み', NULL, 1),
  ('req_s04_20261217', 'store_01', 'staff_04', '2026-12-17', 'partial',     '10:00', '15:00', '今週は扶養枠調整のため週16時間以内に抑えたいです', '{"latest_end":"15:00","max_hours_note":16}', 1),
  ('req_s04_20261218', 'store_01', 'staff_04', '2026-12-18', 'partial',     '10:00', '15:00', NULL, NULL, 1),
  ('req_s04_20261219', 'store_01', 'staff_04', '2026-12-19', 'unavailable', NULL,    NULL,    '土日祝は家庭の事情で休み', NULL, 1),
  ('req_s04_20261220', 'store_01', 'staff_04', '2026-12-20', 'unavailable', NULL,    NULL,    NULL, NULL, 1),

  -- staff_05 (伊藤 真由美: ランチキッチンパート、扶養内)
  ('req_s05_20261214', 'store_01', 'staff_05', '2026-12-14', 'partial',     '10:00', '14:30', '開店仕込み〜ランチ片付けまで可', NULL, 1),
  ('req_s05_20261215', 'store_01', 'staff_05', '2026-12-15', 'partial',     '10:00', '14:30', NULL, NULL, 1),
  ('req_s05_20261216', 'store_01', 'staff_05', '2026-12-16', 'partial',     '10:00', '14:30', NULL, NULL, 1),
  ('req_s05_20261217', 'store_01', 'staff_05', '2026-12-17', 'unavailable', NULL,    NULL,    NULL, NULL, 1),
  ('req_s05_20261218', 'store_01', 'staff_05', '2026-12-18', 'partial',     '10:00', '15:00', NULL, NULL, 1),
  ('req_s05_20261219', 'store_01', 'staff_05', '2026-12-19', 'partial',     '10:00', '15:00', '土曜のランチなら入れます', NULL, 1),
  ('req_s05_20261220', 'store_01', 'staff_05', '2026-12-20', 'unavailable', NULL,    NULL,    NULL, NULL, 1),

  -- staff_06 (渡辺 翔太: 大学生ホール・ドリンク)
  ('req_s06_20261214', 'store_01', 'staff_06', '2026-12-14', 'partial',     '17:30', '23:00', '5限が終わってからなので17:30〜、ゼミが長引いたら18:00になるかも', '{"earliest_start":"18:00","latest_end":"23:00","is_tentative":true}', 1),
  ('req_s06_20261215', 'store_01', 'staff_06', '2026-12-15', 'unavailable', NULL,    NULL,    'サークル活動のため休み', NULL, 1),
  ('req_s06_20261216', 'store_01', 'staff_06', '2026-12-16', 'partial',     '17:00', '23:00', NULL, NULL, 1),
  ('req_s06_20261217', 'store_01', 'staff_06', '2026-12-17', 'unavailable', NULL,    NULL,    'レポート課題のため休み希望', NULL, 1),
  ('req_s06_20261218', 'store_01', 'staff_06', '2026-12-18', 'partial',     '17:00', '23:00', '金曜締め作業まで入れます', NULL, 1),
  ('req_s06_20261219', 'store_01', 'staff_06', '2026-12-19', 'available',   '10:00', '23:00', '終日どこでも可', NULL, 1),
  ('req_s06_20261220', 'store_01', 'staff_06', '2026-12-20', 'available',   '14:00', '23:00', NULL, NULL, 1),

  -- staff_07 (山本 陸: 大学生キッチン・締め)
  ('req_s07_20261214', 'store_01', 'staff_07', '2026-12-14', 'partial',     '17:00', '23:00', NULL, NULL, 1),
  ('req_s07_20261215', 'store_01', 'staff_07', '2026-12-15', 'partial',     '17:00', '23:00', '終電が23:20なので23:00には退勤したい', '{"latest_end":"23:00","is_tentative":false}', 1),
  ('req_s07_20261216', 'store_01', 'staff_07', '2026-12-16', 'unavailable', NULL,    NULL,    NULL, NULL, 1),
  ('req_s07_20261217', 'store_01', 'staff_07', '2026-12-17', 'partial',     '18:00', '23:00', '18時から入れます', NULL, 1),
  ('req_s07_20261218', 'store_01', 'staff_07', '2026-12-18', 'partial',     '17:00', '23:00', NULL, NULL, 1),
  ('req_s07_20261219', 'store_01', 'staff_07', '2026-12-19', 'available',   '11:00', '23:00', NULL, NULL, 1),
  ('req_s07_20261220', 'store_01', 'staff_07', '2026-12-20', 'available',   '11:00', '23:00', NULL, NULL, 1),

  -- staff_08 (中村 彩花: 専門学生ホール・ドリンク)
  ('req_s08_20261214', 'store_01', 'staff_08', '2026-12-14', 'unavailable', NULL,    NULL,    '平日は授業が詰まってて厳しめ', NULL, 1),
  ('req_s08_20261215', 'store_01', 'staff_08', '2026-12-15', 'partial',     '18:00', '22:00', '18時から22時までなら可', NULL, 1),
  ('req_s08_20261216', 'store_01', 'staff_08', '2026-12-16', 'unavailable', NULL,    NULL,    NULL, NULL, 1),
  ('req_s08_20261217', 'store_01', 'staff_08', '2026-12-17', 'partial',     '18:00', '22:30', NULL, NULL, 1),
  ('req_s08_20261218', 'store_01', 'staff_08', '2026-12-18', 'partial',     '17:30', '23:00', NULL, NULL, 1),
  ('req_s08_20261219', 'store_01', 'staff_08', '2026-12-19', 'available',   '10:00', '22:00', '土日しっかり入りたいです', NULL, 1),
  ('req_s08_20261220', 'store_01', 'staff_08', '2026-12-20', 'available',   '10:00', '22:00', NULL, NULL, 1),

  -- staff_09 (小林 拓海: Wワーク・オールラウンダー)
  ('req_s09_20261214', 'store_01', 'staff_09', '2026-12-14', 'partial',     '18:30', '23:00', '昼の本業が終わり次第向かいます。18:30〜', NULL, 1),
  ('req_s09_20261215', 'store_01', 'staff_09', '2026-12-15', 'partial',     '18:30', '23:00', 'キッチンでもホールでも足りない方に入れます', NULL, 1),
  ('req_s09_20261216', 'store_01', 'staff_09', '2026-12-16', 'partial',     '18:30', '23:00', NULL, NULL, 1),
  ('req_s09_20261217', 'store_01', 'staff_09', '2026-12-17', 'unavailable', NULL,    NULL,    '本業の飲み会のため休み', NULL, 1),
  ('req_s09_20261218', 'store_01', 'staff_09', '2026-12-18', 'partial',     '18:30', '23:00', NULL, NULL, 1),
  ('req_s09_20261219', 'store_01', 'staff_09', '2026-12-19', 'available',   '15:00', '23:00', NULL, NULL, 1),
  ('req_s09_20261220', 'store_01', 'staff_09', '2026-12-20', 'available',   '10:00', '23:00', NULL, NULL, 1),

  -- staff_10 (加藤 凛: 新人ホール・ランチ&土日メイン、未提出日も含む)
  ('req_s10_20261214', 'store_01', 'staff_10', '2026-12-14', 'unavailable', NULL,    NULL,    NULL, NULL, 1),
  ('req_s10_20261215', 'store_01', 'staff_10', '2026-12-15', 'partial',     '11:00', '15:00', '空きコマでランチだけ入れます', NULL, 1),
  ('req_s10_20261216', 'store_01', 'staff_10', '2026-12-16', 'partial',     '11:00', '15:00', NULL, NULL, 1),
  ('req_s10_20261217', 'store_01', 'staff_10', '2026-12-17', 'unavailable', NULL,    NULL,    NULL, NULL, 1),
  ('req_s10_20261218', 'store_01', 'staff_10', '2026-12-18', 'unavailable', NULL,    NULL,    NULL, NULL, 0), -- 未提出サンプル
  ('req_s10_20261219', 'store_01', 'staff_10', '2026-12-19', 'partial',     '11:00', '17:00', 'まだレジは不慣れなのでホール中心だと助かります', '{"preferred_role":"hall"}', 1),
  ('req_s10_20261220', 'store_01', 'staff_10', '2026-12-20', 'partial',     '11:00', '17:00', NULL, NULL, 1);

-- -----------------------------------------------------------------------------
-- 4. シフト (shifts: 初日 2026-12-14 の下書きサンプルデータ)
-- -----------------------------------------------------------------------------
INSERT INTO shifts (shift_id, store_id, staff_id, shift_date, start_time, end_time, break_minutes, assigned_role, ai_reasoning, compliance_warnings_json, is_confirmed) VALUES
  ('shf_20261214_s02', 'store_01', 'staff_02', '2026-12-14', '10:00', '18:00', 60, 'kitchen',   '開店仕込み〜ランチ・アイドル帯のキッチン責任者として配置（実働7hのため60分休憩確保）', '[]', 0),
  ('shf_20261214_s05', 'store_01', 'staff_05', '2026-12-14', '10:00', '14:30', 0,  'open_prep', '希望時間内で開店仕込み・ランチキッチン補助として配置', '[]', 0),
  ('shf_20261214_s04', 'store_01', 'staff_04', '2026-12-14', '10:00', '15:00', 0,  'hall',      'お迎え制約15:00厳守に合わせランチホール・レジ担当として配置', '[]', 0),
  ('shf_20261214_s01', 'store_01', 'staff_01', '2026-12-14', '14:00', '23:00', 60, 'leader',    'アイドル帯の引継ぎからディナーピーク・締め作業のリーダーとして配置', '[]', 0),
  ('shf_20261214_s03', 'store_01', 'staff_03', '2026-12-14', '17:00', '23:00', 45, 'hall',      'ディナーホール・ドリンク対応（6h勤務のため45分休憩設定）', '[]', 0),
  ('shf_20261214_s06', 'store_01', 'staff_06', '2026-12-14', '18:00', '23:00', 0,  'drink',     'ゼミ延長リスクを考慮し18:00開始で余裕を持って配置', '[]', 0),
  ('shf_20261214_s07', 'store_01', 'staff_07', '2026-12-14', '17:00', '23:00', 45, 'kitchen',   'ディナーキッチン・締め作業担当（6h勤務のため45分休憩設定）', '[]', 0),
  ('shf_20261214_s09', 'store_01', 'staff_09', '2026-12-14', '18:30', '23:00', 0,  'hall',      'ディナーピーク時間帯のホール・レジ補強として配置', '[]', 0);
