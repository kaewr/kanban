// Adds the staff of all four units (BR-29) with the default password
// (must_change_password = true -> FR-02 warning; admins and unit heads must change it
// first, BR-59 / BR-60). Safe to run more than once: a person is skipped when the
// fixed username OR the same display name already exists, and existing accounts are
// never changed (role changes of existing people are done by an admin in the app).
//
// Usage: npm run db:seed-users          (local, .env.local)
//        npm run db:seed-users:prod     (production, .env.prod) — only when asked
import { createClient } from "@supabase/supabase-js";

type Role = "user" | "head" | "admin";
type Person = { username: string; displayName: string; position: string; role: Role };

// Names without titles (นาย/นาง/นางสาว/ว่าที่ร้อยตรีหญิง), as in the rest of the app.
const STAFF: Record<string, Person[]> = {
  academic: [
    { username: "academic01", displayName: "ดลทิชา เชี่ยวสุวรรณ", position: "นักวิชาการศึกษา (หัวหน้างาน)", role: "head" },
    { username: "academic02", displayName: "นภัทร ไชยมงคล", position: "นักวิชาการศึกษา", role: "user" },
    { username: "academic03", displayName: "ณัฏฐ์ กรีธาชาติ", position: "นักวิชาการศึกษา", role: "user" },
    { username: "academic04", displayName: "กิตติคุณ นุผัด", position: "นักวิชาการศึกษา", role: "user" },
    { username: "academic05", displayName: "ประนอม เครือวัลย์", position: "นักวิทยาศาสตร์", role: "user" },
    { username: "academic06", displayName: "ทิวากร สมวรรณ", position: "ครู", role: "user" },
    { username: "academic07", displayName: "ธวัชชัย แสนแก้ว", position: "ครู", role: "user" },
  ],
  administration: [
    {
      username: "administration01",
      displayName: "โกลัญญา ตายะ",
      position: "นักวิเคราะห์นโยบายและแผน ชำนาญการพิเศษ (หัวหน้าสำนักงานคณะ)",
      role: "admin",
    },
    { username: "administration02", displayName: "รณชัย ทิพย์มณฑา", position: "บุคลากร ชำนาญการ (หัวหน้างาน)", role: "head" },
    { username: "administration03", displayName: "วันเพ็ญ ถาวรโชติ", position: "เจ้าหน้าที่บริหารงานทั่วไป", role: "user" },
    { username: "administration04", displayName: "หนึ่งฤทัย กัลณา", position: "นักวิชาการพัสดุ", role: "user" },
    { username: "administration05", displayName: "ศิรินทรา บุญมา", position: "เจ้าหน้าที่บริหารงานทั่วไป", role: "user" },
    { username: "administration06", displayName: "สุธิดา เดชะตา", position: "นักวิชาการการเงินและบัญชี", role: "user" },
    { username: "administration07", displayName: "มยุเรศ แสงสว่าง", position: "นักประชาสัมพันธ์ ชำนาญการ", role: "user" },
    { username: "administration08", displayName: "ภานุวัฒน์ โลมากุล", position: "นักวิชาการโสตทัศนศึกษา", role: "user" },
    { username: "administration09", displayName: "พงศกร ศิริคำน้อย", position: "นักวิชาการคอมพิวเตอร์", role: "user" },
    { username: "administration10", displayName: "สุวิมล นามจิต", position: "เจ้าหน้าที่บริหารงานทั่วไป", role: "user" },
    { username: "administration11", displayName: "สิริรัตน์ บัวเทศ", position: "เจ้าหน้าที่บริหารงานทั่วไป", role: "user" },
  ],
  planning: [
    { username: "planning01", displayName: "กมลทิพย์ รักเป็นไทย", position: "นักวิชาการศึกษา (หัวหน้างาน)", role: "head" },
    { username: "planning02", displayName: "กิ่งกาญจน์ สิงห์ประดัง", position: "นักวิชาการศึกษา", role: "user" },
    { username: "planning03", displayName: "นุชรารัตน์ ถาวะดี", position: "เจ้าหน้าที่บริหารงานทั่วไป", role: "user" },
  ],
  digital_skills: [
    { username: "digital01", displayName: "วราพงษ์ คล่องแคล่ว", position: "นักวิชาการศึกษา (หัวหน้างาน)", role: "head" },
    { username: "digital02", displayName: "นภัสวรรณ คำอิสสระ", position: "เจ้าหน้าที่บริหารงานทั่วไป", role: "user" },
  ],
};

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing env ${name}`);
    process.exit(1);
  }
  return value;
}

const url = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
const supabase = createClient(url, requireEnv("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});
const password = requireEnv("DEFAULT_PASSWORD");

console.log(`Project: ${new URL(url).hostname}\n`);

const { data: existing, error: readError } = await supabase.from("profiles").select("username, display_name");
if (readError) throw new Error(`read profiles: ${readError.message}`);
const usernames = new Set(existing.map((p) => p.username));
const names = new Set(existing.map((p) => p.display_name));

let created = 0;
let skipped = 0;
for (const [unitId, people] of Object.entries(STAFF)) {
  console.log(`[${unitId}]`);
  for (const person of people) {
    if (usernames.has(person.username) || names.has(person.displayName)) {
      skipped++;
      console.log(`  skip   ${person.displayName} (already exists)`);
      continue;
    }

    const auth = await supabase.auth.admin.createUser({
      email: `${person.username}@kanban.local`, // BR-21
      password,
      email_confirm: true,
    });
    if (auth.error || !auth.data.user) throw new Error(`create ${person.username}: ${auth.error?.message}`);

    const { error } = await supabase.from("profiles").insert({
      id: auth.data.user.id,
      username: person.username,
      display_name: person.displayName,
      unit_id: unitId,
      position: person.position,
      role: person.role,
      must_change_password: true,
    });
    if (error) {
      await supabase.auth.admin.deleteUser(auth.data.user.id);
      throw new Error(`profile ${person.username}: ${error.message}`);
    }
    created++;
    console.log(`  added  ${person.displayName} — ${person.position} (${person.role})`);
  }
}

console.log(`\nDone: ${created} added, ${skipped} skipped.`);
