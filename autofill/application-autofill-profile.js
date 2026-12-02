/**
 * Application Autofill: answers a question from the profile, without asking ChatGPT. Basics
 * (name, email, phone, links, address, school), the profile's Application answers (work
 * authorization, sponsorship, citizenship, clearance, relocation, salary, notice, how did you hear,
 * background check, drug screen, previous employment, age) and voluntary EEO answers.
 *
 * answerFromProfile(question, profile, job, context?) → { value, alternatives, key } or null. `alternatives`
 * are other wordings of the same answer, for sites whose choices say it differently ("I am not a
 * protected veteran" for "Not a protected veteran"). Uses no extension APIs.
 */
(function () {
  if (window.JobStrikeProfileAnswers) return;

  const DECLINE = ["Decline to self-identify", "I don't wish to answer", "Prefer not to say", "I decline to self-identify", "Choose not to disclose", "Decline to answer"];

  /** Each EEO answer, in the wordings sites use. */
  const EEO_WORDINGS = {
    gender: {
      Male: ["Male", "Man"],
      Female: ["Female", "Woman"],
      "Non-binary": ["Non-binary", "Nonbinary", "Non binary"],
    },
    race: {
      "American Indian or Alaska Native": ["American Indian or Alaska Native", "American Indian", "Native American"],
      Asian: ["Asian", "Asian (Not Hispanic or Latino)", "East Asian"],
      "Black or African American": ["Black or African American", "Black or African American (Not Hispanic or Latino)", "Black"],
      "Native Hawaiian or Other Pacific Islander": ["Native Hawaiian or Other Pacific Islander", "Native Hawaiian or Other Pacific Islander (Not Hispanic or Latino)", "Pacific Islander"],
      White: ["White", "White (Not Hispanic or Latino)", "Caucasian"],
      "Two or more races": ["Two or more races", "Two or More Races (Not Hispanic or Latino)", "Multiracial"],
    },
    hispanicLatino: {
      Yes: ["Yes", "Hispanic or Latino"],
      No: ["No", "Not Hispanic or Latino"],
    },
    veteran: {
      "Not a protected veteran": ["I am not a protected veteran", "Not a protected veteran", "I am not a veteran", "No"],
      "Protected veteran": ["I identify as one or more of the classifications of protected veteran", "I am a protected veteran", "I am a veteran", "Yes"],
    },
    disability: {
      "No disability": ["No, I do not have a disability and have not had one in the past", "No, I don't have a disability", "No"],
      "Has a disability": ["Yes, I have a disability (or previously had a disability)", "Yes, I have a disability", "Yes"],
    },
    transgender: {
      No: ["No", "I do not identify as transgender", "No, I do not identify as transgender"],
      Yes: ["Yes", "I identify as transgender", "Yes, I identify as transgender"],
    },
    sexualOrientation: {
      Heterosexual: ["Heterosexual", "Heterosexual/Straight", "Straight", "Heterosexual or straight"],
      Gay: ["Gay", "Gay or Lesbian"],
      Lesbian: ["Lesbian", "Gay or Lesbian"],
      Bisexual: ["Bisexual", "Bisexual and/or pansexual", "Bisexual or pansexual"],
      Asexual: ["Asexual"],
      Queer: ["Queer"],
    },
  };
  /** Forms that split Asian into groups. */
  const ASIAN_GROUPS = ["East Asian", "South Asian", "Southeast Asian"];

  const text = (value) => String(value ?? "").trim();
  const firstOf = (list) => (Array.isArray(list) ? text(list[0]) : text(list));
  const pageHost = () =>
    typeof location !== "undefined" ? String(location.hostname || "") : "";
  const isWorkdayHost = () => /myworkdayjobs\.com$|myworkdaysite\.com$|\.workday\.com$/i.test(pageHost());
  /** US 10-digit national number from a profile phone (strips leading country 1). */
  const usNationalDigits = (raw) => {
    const digits = text(raw).replace(/\D/g, "");
    return digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  };
  /**
   * True when the form has its own country/dial-code control next to the phone number
   * (intl-tel-input, Greenhouse phone country, Workday phone country, scanned "Phone country"…).
   */
  function hasSeparatePhoneCountryCode(questions) {
    const list = Array.isArray(questions) ? questions : [];
    for (const item of list) {
      const label = text(item?.question);
      if (!label) continue;
      if (/address|residence|citizenship|mailing|home country|country of/i.test(label)) continue;
      if (/phone\s*(country|code)|country\s*(calling\s*)?code|dial(\s*ing)?\s*code|calling code|phone\s*code/i.test(label)) {
        return true;
      }
      // betaR: a list beside the number (Dayforce's "us +1" under "Mobile Phone Number"), or one of dial codes.
      if (item?.element === "dropdown") {
        const options = Array.isArray(item.options) ? item.options.map(String) : [];
        if (/phone|mobile|\bcell\b/i.test(label) && !/type|device|extension/i.test(label)) return true;
        if (options.length >= 2 && options.filter((option) => /\+\s?\d{1,4}\b/.test(option)).length >= options.length * 0.6) return true;
      }
    }
    try {
      const doc = typeof document !== "undefined" ? document : null;
      if (
        doc?.querySelector?.(
          [
            ".iti__flag-container",
            ".iti__country-container",
            ".phone-input__country",
            "[data-testid='phone_number-code']",
            "[data-automation-id*='countryPhone' i]",
            "[data-automation-id*='phone-country' i]",
            "[name*='phoneCountry' i]",
            "[id*='phoneCountry' i]",
            "[aria-label*='country code' i]",
            "[aria-label*='phone country' i]",
          ].join(", "),
        )
      ) {
        return true;
      }
    } catch (_error) {
      /* ignore */
    }
    return false;
  }
  /**
   * Separate country field → `(XXX) XXX-XXXX`.
   * Single phone field (no country control) → `+1 (XXX) XXX-XXXX`.
   */
  const formatAtsPhone = (raw, questions) => {
    const national = usNationalDigits(raw);
    if (national.length !== 10) return text(raw);
    const local = `(${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}`;
    return hasSeparatePhoneCountryCode(questions) ? local : `+1 ${local}`;
  };
  const splitName = (full) => {
    const parts = text(full).split(/\s+/).filter(Boolean);
    return { first: parts[0] || "", last: parts.length > 1 ? parts[parts.length - 1] : "" };
  };
  /**
   * The school in the words school lists use, best first (as altv's SCHOOL_ANSWERS / SCHOOL_SEARCHES):
   * "University of California - Berkeley" → "University of California, Berkeley", "…-Berkeley",
   * "UC Berkeley", "… at Berkeley", "University of California". A school search (Ashby's "Search
   * schools…") is typed with these in turn until its list shows the school. Never a bare "Berkeley"
   * (Berkeley College, Berkeley City College).
   */
  function schoolWords(name) {
    const n = text(name);
    if (!n) return [];
    const words = [];
    const uc = n.match(/^university of california\s*(?:[-–,]|\bat\b)?\s*(.+)$/i);
    if (uc) {
      const campus = uc[1].trim();
      words.push(`University of California, ${campus}`, `University of California-${campus}`, `UC ${campus}`, `University of California at ${campus}`, n, "University of California");
    } else {
      words.push(n.replace(/\s+[-–]\s+/g, ", "), n, n.replace(/\s+[-–]\s+/g, " "));
    }
    return [...new Set(words.filter(Boolean))];
  }
  /**
   * The school's campus, from where the Profile says it studied ("Ann Arbor, MI" → "Ann Arbor"), when the
   * name doesn't already say it: a list of campuses ("University of Michigan - Flint", "- Ann Arbor") then
   * gets the right one, never the first. '' for UC names (schoolWords has their campus).
   */
  function schoolCampus(name, place) {
    const city = text(place).split(",")[0].trim();
    if (!city || /^university of california\b/i.test(text(name))) return "";
    return text(name).toLowerCase().includes(city.toLowerCase()) ? "" : city;
  }
  const schoolAnswer = (name, place = "") => {
    let [value, ...alternatives] = schoolWords(name);
    if (!value) return null;
    const campus = schoolCampus(name, place);
    if (campus) {
      const n = text(name);
      alternatives = [...new Set([value, ...alternatives])];
      value = `${n} - ${campus}`;
      alternatives.unshift(`${n}, ${campus}`, `${n} ${campus}`, `${n} at ${campus}`, `${n}-${campus}`);
      return { value, alternatives, searches: [n, value], key: "school" };
    }
    // What a school search is typed with, in turn (altv's SCHOOL_SEARCHES): the full name, then the
    // campus alone ("Berkeley", which Ashby's search needs), "UC Berkeley", "University of California".
    // Typed only: the list's UC Berkeley is still the one picked, never "Berkeley College".
    const uc = text(name).match(/^university of california\s*(?:[-–,]|\bat\b)?\s*(.+)$/i);
    const searches = uc ? [value, uc[1].trim(), `UC ${uc[1].trim()}`, "University of California"] : [value, ...alternatives];
    return { value, alternatives, searches, key: "school" };
  };

  /** "Nanyang Technological University (NTU) (2012-2016)" → "Nanyang Technological University (NTU)". */
  const school = (value) => text(value).replace(/\s*\(\s*\d{4}\s*[-–]\s*(\d{4}|present)\s*\)\s*$/i, "");

  /** Structured education from profile.education, with legacy university line fallback. */
  function profileEducation(profile) {
    const edu = profile?.education && typeof profile.education === "object" ? profile.education : {};
    const legacyYears = yearsIn(profile?.university);
    return {
      school: text(edu.school) || school(profile?.university),
      // Where the Profile's school is ("Ann Arbor, MI"): picks the campus on a list of them.
      schoolPlace: text(edu.schoolPlace),
      degree: text(edu.degree) || text(edu.degree_name),
      major: text(edu.major) || text(edu.field_of_study),
      startMonth: text(edu.startMonth || edu.start_month),
      startYear: text(edu.startYear || edu.start_year) || legacyYears.start,
      endMonth: text(edu.endMonth || edu.end_month),
      endYear: text(edu.endYear || edu.end_year) || legacyYears.end,
      gpa: text(edu.gpa),
    };
  }
  /** "$120K-$150K/yr (est.)" → 120000 (a number box gets the lower amount). */
  const salaryNumber = (value) => {
    const match = text(value).replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(k)?/i);
    if (!match) return "";
    return String(Math.round(Number(match[1]) * (match[2] ? 1000 : 1)));
  };
  /**
   * A salary question: "base salary", "expected base salary", "salary are you targeting"; also (the
   * forms survey, 2026-12-01) "Salary Requirements", "Requested Compensation Range", "desired annual salary".
   */
  const salaryQuestion = (q) =>
    /\bsalary requirements?\b|\bcompensation (requirements?|range|expectations?)\b|\brequested (compensation|salary|pay)\b|\b(desired|expected|target) (annual|yearly) (salary|compensation|pay)\b|\b(base|desired|expected|target(?:ing|ed)?)\s+(base\s+)?(salary|compensation|pay)\b|\b(salary|compensation|pay)\b[^.\n]{0,40}\b(target(?:ing|ed)?|expectations?|expected|desired|seeking)\b|\bdesired salary\b|\bexpected (base )?salary\b|\bbase salary\b|\b(ote|on[- ]target earnings)\b[^.\n]{0,30}\b(expectations?|expected|desired|target|requirements?)\b|\b(expected|desired|target) (ote|on[- ]target earnings)\b/i.test(
      q,
    );
  /** "$120,000" / "120k" inside a choice. */
  const moneyAmount = (label) => {
    const match = String(label || "").replace(/,/g, "").match(/\$?\s*(\d+(?:\.\d+)?)\s*(k)?/i);
    if (!match) return 0;
    return Math.round(Number(match[1]) * (match[2] ? 1000 : 1));
  };
  const yes = (value) => /^yes$/i.test(text(value));

  const words = (value) => text(value).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
  /** A saved answer for the same question: the same words, or nearly (85% shared, 4+ words). */
  function savedAnswerFor(saved, question) {
    const want = words(question);
    if (!want.length) return null;
    for (const item of saved) {
      const have = words(item.question);
      if (have.join(" ") === want.join(" ")) return item;
      if (have.length < 4 || want.length < 4) continue;
      const a = new Set(have);
      const b = new Set(want);
      const shared = [...a].filter((word) => b.has(word)).length;
      if (shared / new Set([...a, ...b]).size >= 0.85) return item;
    }
    return null;
  }

  const answer = (value, key, alternatives = []) => (text(value) || (Array.isArray(value) && value.length) ? { value, alternatives, key } : null);

  /**
   * Declarative closed-ended defaults (no AI). Match question wording → Yes/No or fixed
   * labels (Human, …) for every field style (dropdown, radio, buttons, text). First match wins.
   */
  /** Other wordings of a Yes or a No, never the opposite answer. */
  const SAME_MEANING = {
    yes: ["Y", "Yes, I have", "Yes, I am", "Yes, I do", "Yes, I will", "I have", "True"],
    no: ["N", "No, I have not", "No, I am not", "No, I do not", "No, I will not", "I have not", "I have never", "Never", "False"],
  };

  const YES_NO_DEFAULT_RULES = [
    {
      key: "nonCompete",
      match: /non[-\s]?compete|non[-\s]?solicit|restrictive covenant/i,
      exclude: /\bi agree\b|terms of|privacy policy/i,
      defaultValue: "No",
      allowText: true,
    },
    // Agree / accept / confirm / acknowledge terms, privacy, statements → Yes.
    {
      key: "termsAccept",
      match:
        /\b(agree|accept|acknowledge|confirm)\b[\s\S]{0,80}\b(terms|privacy|policy|statement|notice|conditions|recruitment)\b|\b(terms|privacy|policy|statement|notice|conditions)\b[\s\S]{0,80}\b(agree|accept|acknowledge|confirm)\b/i,
      exclude: /non[-\s]?compete|non[-\s]?solicit|sponsor|relocat|background (check|screen)|drug (test|screen)/i,
      defaultValue: "Yes",
      alternatives: ["Yes", "I agree", "Agree", "I accept", "Accept", "I confirm", "Confirm", "I acknowledge"],
      allowText: true,
    },
    {
      key: "consentYesNo",
      match: /\b(do you|are you willing to)\b[\s\S]{0,80}\bconsent\b|\bconsent to\b/i,
      exclude: /\bi (agree|consent|acknowledge|certify)\b|terms of|privacy (notice|policy)|sms|text messages?/i,
      defaultValue: "No",
      allowText: true,
    },
    {
      key: "previouslyEmployed",
      match: /former employee|previous(ly)? (employed|worked)|\b(previously|in the past|before|formerly|former|ever)\b[\s\S]{0,60}\b(work(ed)?|employ(ed)?|employee)\b|\b(work(ed)?|employ(ed)?|employee)\b[\s\S]{0,60}\b(previously|in the past|before|formerly|former|ever)\b/i,
      exclude: /\bappl(y|ied|ication)\b/i,
      defaultValue: "No",
      allowText: true,
    },
    // "Are you human, or AI bot?" — pick Human (never CAPTCHA widgets).
    {
      key: "humanOrBot",
      match: /are you (a |an )?(human|person)|human,?\s+or\s+(an?\s+)?(ai|bot|robot)|(human|person).{0,40}(ai|bot|robot)|(ai|bot|robot).{0,40}(human|person)|not a (bot|robot)/i,
      exclude: /captcha|recaptcha|h-?captcha|turnstile|puzzle|verify you('re| are) (not )?a robot/i,
      defaultValue: "Human",
      alternatives: ["Human", "I am human", "I am a human", "Human being", "Not a bot", "Not a robot", "Person", "No"],
      allowText: true,
    },
    // "Was this application prepared … by an AI system / language model / automated agent?"
    {
      key: "aiPreparedApplication",
      match:
        /prepared or submitted[\s\S]{0,80}\b(ai|language model|automated agent|chatgpt)\b|\b(ai system|language model|automated agent|chatgpt)\b[\s\S]{0,80}\b(prepared|submitted|wrote|generated|assisted)\b|generated by (an?\s+)?(ai|language model|chatgpt)|assisted by (an?\s+)?(ai|language model)/i,
      defaultValue: "No",
      allowText: true,
    },
  ];

  const CHOICE_ELEMENTS = /^(dropdown|radio group|checkbox group|yes\/no buttons)$/;

  /** Whether this scanned control can take a closed Yes/No (or Human/Bot) rule answer. */
  function yesNoFieldOk(question, rule) {
    const style = question.answerStyle || "";
    const element = question.element || "";
    if (style === "Yes or No") return true;
    if (CHOICE_ELEMENTS.test(element)) return true;
    // A text box only when the question really asks yes or no ("Have you…?"), not "Provide two references…".
    if (rule.allowText && /^(text|long text)$/.test(element)) {
      const asked = String(question.question || "").trim();
      // Not an instruction that starts like a question: "Do your best to convince us…", "Do tell us…".
      if (/^do (your|the|a|an|it|this|that|so|tell|share|explain|describe)\b|\b(convince|explain|describe|elaborate|tell us|share with us|in a few sentences|paragraphs?)\b/i.test(asked)) return false;
      return asked.length <= 250 && /^(are|do|did|does|have|has|had|were|was|will|would|is|can|could|should)\b/i.test(asked);
    }
    const options = question.options || [];
    if (options.length && options.filter((option) => /^(yes|no)$/i.test(String(option).trim())).length >= 2) return true;
    // Human vs AI/Bot option lists.
    if (
      options.length >= 2 &&
      options.some((option) => /\bhuman\b|\bperson\b/i.test(String(option))) &&
      options.some((option) => /\b(ai|bot|robot)\b/i.test(String(option)))
    ) {
      return true;
    }
    return false;
  }

  function matchYesNoRule(question, qa) {
    const raw = text(question.question);
    if (!raw) return null;
    for (const rule of YES_NO_DEFAULT_RULES) {
      if (!rule.match.test(raw)) continue;
      if (rule.exclude && rule.exclude.test(raw)) continue;
      if (!yesNoFieldOk(question, rule)) continue;
      const value = text(qa[rule.key]) || rule.defaultValue;
      if (!value) continue;
      // Other wordings of the SAME answer only: "No" must never fall back to "Yes" (or the reverse)
      // when a form words its choices differently ("No, I have not").
      const alternatives = Array.isArray(rule.alternatives) && rule.alternatives.length ? rule.alternatives : SAME_MEANING[value.toLowerCase()] || [];
      return answer(value, rule.key, alternatives.filter((item) => item !== value));
    }
    return null;
  }

  /**
   * The profile's answer to one question, or null when the profile doesn't know it (ChatGPT
   * answers those). Agreements and uploads are never answered here.
   */
  /**
   * Race "Asian": the profile's Asian group when it has one (East, South or Southeast Asian), so a
   * form that splits Asian gets the right one. Without a group, such a form isn't guessed:
   * { needs } says what to do instead.
   */
  function asianAnswer(options, group) {
    const set = ASIAN_GROUPS.includes(text(group)) ? text(group) : "";
    const split = options.filter((option) => /\basian\b/i.test(option) && !/^asian\b/i.test(text(option))).length >= 2;
    // The group in a list's own words first ("Asian Indian"), then Asian (the user, 2026-12-02: Hispanic No →
    // race Asian → "What is your specific ethnicity?" → the group).
    // Never a bare "Indian": it is "American Indian or Alaska Native" too.
    const GROUP_WORDS = { "South Asian": ["Asian Indian", "Asian - South", "Asian (South)"], "East Asian": ["Asian - East", "Asian (East)"], "Southeast Asian": ["Asian - Southeast", "Asian (Southeast)"] };
    if (set) return answer(set, "eeo.race", [...(GROUP_WORDS[set] || []), "Asian", "Asian (Not Hispanic or Latino)"]);
    if (split) return { value: "", alternatives: [], key: "eeo.race", needs: "pick East, South or Southeast Asian (or set the Asian group on the profile)" };
    return answer("Asian", "eeo.race", ["Asian (Not Hispanic or Latino)"]);
  }

  const AGREEMENT_YES = ["Yes", "I agree", "Agree", "I accept", "Accept", "I confirm", "Confirm", "I acknowledge", "Acknowledge"];

  /** A choice that says no / declines ("No - I do not consent…", "Opt out of recording"): never picked to agree. */
  const DECLINES = /^\s*no\b|\b(do not|don't|decline|disagree|opt[\s-]?out|refuse|not consent)\b/i;
  /** Agree / confirm / accept / acknowledge checkboxes → Yes (or the lone option's own label). */
  function answerAgreement(question) {
    const options = (question.options || []).map(String).filter((item) => item.trim());
    if (question.answerStyle === "Yes or No" || options.some((option) => /^(yes|y)$/i.test(option.trim()))) {
      return answer("Yes", "agreement", AGREEMENT_YES.slice(1));
    }
    if (options.length === 1) return answer(options[0], "agreement", AGREEMENT_YES);
    const affirmative = options.filter((option) =>
      /\b(agree|accept|confirm|acknowledge|consent|certify|attest)\b/i.test(option) && !DECLINES.test(option),
    );
    if (affirmative.length) return answer(affirmative, "agreement", AGREEMENT_YES);
    const notDeclining = options.filter((option) => !DECLINES.test(option));
    if (notDeclining.length) return answer(notDeclining, "agreement", AGREEMENT_YES);
    return answer("Yes", "agreement", AGREEMENT_YES.slice(1));
  }

  function answerFromProfile(question, profile, job = {}, context = {}) {
    if (!profile || question.element === "file") return null;
    if (question.kind === "agreement") return answerAgreement(question);
    const formQuestions = context.questions || job.questions || [];
    const q = text(question.question).toLowerCase();
    const style = question.answerStyle || "";
    const options = question.options || [];
    const choice = /group|buttons|dropdown/.test(question.element);
    const qa = profile.application_answers?.questions || {};
    const eeo = profile.application_answers?.eeo || {};
    const name = splitName(profile.full_name);

    // betaR: altv's confirmed answers and remote-job questions first (autofill/betar-rules.js).
    const betar = window.BetarRules?.answer?.(question, profile, { questions: formQuestions, job });
    if (betar?.leave) return null;
    if (betar) return betar;

    // Voluntary EEO: the profile's choice, in the site's wording.
    if (question.kind === "eeo") {
      // "Is the gender you identify with the same as the sex registered at birth?": not transgender → Yes.
      if (question.eeo === "sameAsBirth") {
        const transgender = text(eeo.transgender);
        if (!transgender) return null;
        if (/decline/i.test(transgender)) return answer(transgender, "eeo.sameAsBirth", DECLINE);
        return /^yes$/i.test(transgender) ? answer("No", "eeo.sameAsBirth", ["No, it is not"]) : answer("Yes", "eeo.sameAsBirth", ["Yes, it is"]);
      }
      const value = eeo[question.eeo];
      if (!value) return null;
      if (/decline/i.test(value)) return answer(value, `eeo.${question.eeo}`, DECLINE);
      if (question.eeo === "race" && value === "Asian") return asianAnswer(options, eeo.asianGroup);
      // "Do you identify as LGBTQ+?": from the profile's sexual orientation and transgender answers.
      if (/\blgbtq/i.test(q)) {
        const transgender = text(eeo.transgender);
        if (/decline/i.test(transgender)) return answer(transgender, "eeo.lgbtq", DECLINE);
        const identifies = (value && !/^heterosexual$/i.test(value)) || /^yes$/i.test(transgender);
        return identifies
          ? answer("I do identify as LGBTQ+", "eeo.lgbtq", ["I identify as LGBTQ+", "Yes"])
          : answer("I do not identify as LGBTQ+", "eeo.lgbtq", ["I don't identify as LGBTQ+", "No"]);
      }
      return answer(value, `eeo.${question.eeo}`, EEO_WORDINGS[question.eeo]?.[value] || []);
    }

    // Saved answers (Save to profile in the dialog): the same question, worded the same or nearly.
    const saved = profile.application_answers?.saved || [];
    // Never for a technical question (the user, 2026-12-01): ChatGPT answers those for each job.
    if (question.kind === "question" && saved.length && !window.BetarTech?.isTech?.(question)) {
      const hit = savedAnswerFor(saved, question.question);
      if (hit) return answer(hit.answer, "saved");
    }

    // Work eligibility: "authorized … without (needing) sponsorship" asks both at once.
    if (/authori[sz]ed|eligible|right to work/.test(q) && /without\b[^.?]*sponsor/.test(q)) {
      return answer(yes(qa.workAuthorized) && !yes(qa.needsSponsorship) ? "Yes" : "No", "workAuthorizedWithoutSponsorship");
    }
    if (/sponsor|work visa|visa status|immigration (case|petition)/.test(q) && !/specify|which|what type|type of visa/.test(q)) return answer(qa.needsSponsorship, "needsSponsorship");
    // Also "authorized to lawfully work", "legally eligible to work", "permitted to work" (2026-11-30).
    if (
      /(legally |lawfully )?(authori[sz]ed|eligible|permitted|allowed|entitled) to (legally |lawfully )?(work|be employed|(begin|start|commence|accept) (employment|work))|right to work|work authori[sz]ation|(legally|lawfully) (able|permitted) to work/.test(q) &&
      (style === "Yes or No" || choice)
    ) {
      // A list in sentences (SpaceX: "I am authorized to work in the United States for any employer"): that one.
      const anyEmployer = yes(qa.workAuthorized) && !yes(qa.needsSponsorship)
        ? ["I am authorized to work in the United States for any employer", "Authorized to work for any employer", "Yes, I am authorized to work in the United States", "Yes, I am authorized"]
        : [];
      return answer(qa.workAuthorized, "workAuthorized", anyEmployer);
    }
    // "If offered employment, would you be able to provide employment eligibility…?" / E-Verify. Not the citizenship-status list.
    if (/e-?verify|provide employment eligibility|employment eligibility to work/.test(q) && (style === "Yes or No" || choice)) {
      return answer(qa.workAuthorized, "workAuthorized");
    }
    if (/citizenship\s*\/\s*employment eligibility|citizenship status|employment eligibility/.test(q) && options.length) {
      if (yes(qa.usCitizen)) return answer("U.S. Citizen", "usCitizen", ["I am a U.S. Citizen/Permanent Resident", "US Citizen", "U.S. Citizen or Permanent Resident"]);
      if (yes(qa.workAuthorized) && !yes(qa.needsSponsorship)) return answer("Allowed to work for any employer", "workAuthorized", ["Non-citizen allowed to work for any employer"]);
      return null;
    }
    if (/u\.?s\.? person/.test(q) && options.length) {
      return yes(qa.usCitizen) ? answer("I am a U.S. person", "usCitizen") : null;
    }
    if (/\bcitizen/.test(q)) {
      if (question.element === "checkbox group" && options.some((option) => /united states/i.test(option))) {
        return yes(qa.usCitizen) ? answer(["United States of America"], "usCitizen", ["United States", "USA"]) : null;
      }
      if (style === "Yes or No") return answer(qa.usCitizen, "usCitizen");
    }
    if (/security clearance|\bclearance\b/.test(q)) {
      if (style === "Yes or No") return answer(qa.securityClearance && qa.securityClearance !== "None" ? "Yes" : "No", "securityClearance");
      if (choice) return answer(qa.securityClearance, "securityClearance");
    }
    if (/relocat/.test(q) && (style === "Yes or No" || choice)) return answer(qa.willingToRelocate, "willingToRelocate");
    if (/background (check|screen)/.test(q) && (style === "Yes or No" || choice)) return answer(qa.backgroundCheck, "backgroundCheck");
    if (/drug (test|screen)/.test(q) && (style === "Yes or No" || choice)) return answer(qa.drugScreen, "drugScreen");
    if (/\b(18|eighteen) years|at least 18|over 18|age of 18/.test(q) && (style === "Yes or No" || choice)) return answer(qa.over18, "over18");

    // Declarative Yes/No defaults: non-compete, consent Yes/No, previously employed, … (all field styles).
    const yesNoDefault = matchYesNoRule(question, qa);
    if (yesNoDefault) return yesNoDefault;

    if (/how did you (first |initially |originally )?(hear|find|learn)|how (you|did you) (first )?(found|find|heard|came across) (us|about us|this|our)|how you (first )?(heard|learned) (of|about) us|where did you (first )?(hear|find|learn)|referral source|source of (your )?application/.test(q)) {
      const saved = text(qa.howDidYouHear);
      // Workday lists usually offer Indeed / Company Career Site — try those before LinkedIn.
      if (isWorkdayHost()) {
        const preferred = [
          "Indeed",
          "Company Career Site",
          "Company Careers Site",
          "Company Website",
          "Company website",
          "Career Site",
          "Careers Site",
        ];
        const value = preferred.includes(saved) ? saved : "Indeed";
        const alternatives = [...preferred, saved, "Job board", "Online job board", "LinkedIn", "Other"].filter(
          (item, index, list) => item && item !== value && list.indexOf(item) === index,
        );
        return answer(value, "howDidYouHear", alternatives);
      }
      return answer(saved || "LinkedIn", "howDidYouHear", ["Indeed", "Company Career Site", "Job board", "Online job board", "Other"]);
    }
    // Education dates / school / degree / major from structured profile.education (legacy university line fallback).
    const edu = profileEducation(profile);
    if (/education/i.test(String(question.section || "")) && question.kind === "question") {
      if (/\b(school|university|college|institution)\b/.test(q)) return schoolAnswer(edu.school, edu.schoolPlace);
      if (/^degree$|degree name|degree type/.test(q)) return answer(edu.degree, "degree", degreeAlternatives(edu.degree));
      if (/field of study|major|discipline|concentration/.test(q)) return answer(edu.major, "major");
      if (/\bgpa\b|overall result|grade point/.test(q)) return answer(edu.gpa, "gpa");
      const dated = educationDateAnswer(
        question,
        { start: edu.startYear, end: edu.endYear },
        "education",
        { start: edu.startMonth, end: edu.endMonth },
      );
      if (dated) return dated;
    }
    // Not an education row's "Start date year".
    if (/notice period|earliest (availability|start|date)|start date|when (can|could) you start|available to start|availability to start/.test(q) && !choice && !question.section && question.element !== "number" && question.element !== "date" && !/\byear\b/.test(q)) return answer(qa.noticePeriod, "noticePeriod");
    // Pay period next to a salary box (Breezy: Hourly / Weekly / Monthly / Yearly): yearly when the salary is.
    if (/\b(salary|pay|compensation)\b.*\b(period|frequency|per)\b|\bpay (period|frequency)\b/.test(q)) {
      const desired = text(qa.desiredSalary) || text(job.salary);
      const yearly = /\d\s*k\b|\/\s*y(ea)?r|\byear|\bannual/i.test(desired) || Number(salaryNumber(desired)) >= 1000;
      return desired && yearly ? answer("Yearly", "desiredSalary", ["Annually", "Annual", "Per year", "Year"]) : null;
    }
    if (/\b(salary|pay|compensation)\b.*\bcurrency\b/.test(q)) return null;
    if (salaryQuestion(q)) {
      const desired = text(qa.desiredSalary) || text(job.salary);
      if (!desired) return null;
      if (choice) {
        const amount = Number(salaryNumber(desired));
        const bands = (options || [])
          .map((label) => ({ label, n: moneyAmount(label) }))
          .filter((item) => item.n >= 1000);
        if (!amount || bands.length < 2) return null;
        const met = bands.filter((item) => item.n <= amount).sort((a, b) => b.n - a.n);
        if (!met.length) return null;
        return answer(met[0].label, "desiredSalary");
      }
      return answer(question.element === "number" ? salaryNumber(desired) : desired, "desiredSalary");
    }

    // Basics.
    // Preferred / nickname: use legal first name (Greenhouse often requires Preferred First Name).
    if (/preferred (first )?name|nickname/.test(q)) return answer(name.first, "preferredName");
    if (/\bfirst name\b|given name/.test(q) || style === "first name") return answer(name.first, "firstName");
    if (/\blast name\b|surname|family name/.test(q) || style === "last name") return answer(name.last, "lastName");
    // The real current job (the Profile's), never another company a tailored Resume lists first (the user, 2026-11-30).
    if (
      (/^(current|present) (company|employer)( name)?\??$|^employer( name)?$|^company( name)?$/.test(q) ||
        /^(where|which company|what company) (have you|did you|do you|are you)( most recently| currently)? (work(ed|ing)?|employed)( at| for)?\??$|^(most recent|current|latest|present)( or (most recent|current|latest|present))? (employer|company)( name)?\??$|^(name of )?(your )?(current|most recent)( or (most recent|current))? (employer|company)\??$/.test(q)) &&
      !question.section &&
      !choice
    ) {
      const value = text(profile.currentCompany) || text(profile.current_company);
      if (value) return answer(value, "currentCompany");
      // Not known: you set it once (never the tailored Resume's first company, never ChatGPT's guess).
      return { value: "", alternatives: [], key: "currentCompany", needs: "set Current company on the Defaults tab (Personal info), or add your current job on romva.space (Edit Profile → Work experience)" };
    }
    // The whole name goes in a text box only ("Legal Name: I have a preferred name" is a checkbox).
    if (
      !choice &&
      (style === "full name" || /^(full |legal |your )?name$|full name|legal name/.test(q))
    ) {
      return answer(profile.full_name, "fullName");
    }
    // A long question that only mentions an email or phone (references, contacts) isn't asking for yours.
    const short = q.length <= 40;
    if (style === "email" || (short && /e-?mail/.test(q)) || (short && /\busername\b/.test(q) && /@/.test(firstOf(profile.work_emails)))) {
      return answer(firstOf(profile.work_emails), "email");
    }
    // Create-account / sign-in password (and Confirm password) from the profile default.
    // Not "a link to your portfolio and the password to access it": the account password goes only in a password box.
    if (style === "password" || question.element === "password" || (/\bpassword\b/.test(q) && !/portfolio|portofolio|protfolio|protfilio|porfolio|\blink\b|\burl\b|website|figma|behance|dribbble|access it/.test(q))) {
      const password = text(qa.defaultPassword);
      return password ? answer(password, "defaultPassword") : null;
    }
    if ((style === "phone" || (short && /\bphone\b|mobile number|\bcell\b|^mobile$/.test(q))) && !/type|country|extension/.test(q) && !choice) {
      return answer(formatAtsPhone(firstOf(profile.phone_numbers), formQuestions), "phone");
    }
    // LinkedIn: always the profile's (betaR: confirmed answer — also an optional LinkedIn box).
    // Also misspelled: "Linkdin profile" (2026-11-30), "Linkedn", "Linked In", "Linked-in".
    // A field for the link ("LinkedIn", "LinkedIn Profile/Website", "Your LinkedIn URL"), not a question that
    // only mentions LinkedIn ("How do you find engineers who aren't active on LinkedIn?", Helius 2026-11-30).
    if (/linked[\s-]?in|linkdin|linkedn|linkdn|lnkd\.in/.test(q)) {
      const asks = /^(how|what|why|when|which|where|who|describe|tell|explain|do|does|did|are|is|have|has|can|could|would|will)\b/.test(q);
      const forLink = /\b(your|a|the) (linked[\s-]?in|linkdin|linkedn)\b|\b(linked[\s-]?in|linkdin|linkedn) (profile|page|account|url|link|handle)\b/.test(q);
      if (!asks && (q.length <= 60 || forLink)) return text(profile.linkedin) ? answer(profile.linkedin, "linkedin") : null;
    }
    // betaR: a portfolio / personal website box gets the website; GitHub / GitLab / code repository the GitHub link.
    // (Forms misspell it: "protfilio", "portofolio".)
    const portfolio = /portfolio|portofolio|protfolio|protfilio|portfilio|porfolio/.test(q);
    if ((portfolio || /personal (website|site)|^website\b|your website/.test(q)) && text(profile.website)) return answer(profile.website, "website");
    if (portfolio || /github|gitlab|personal (website|site)|code repository/.test(q)) return answer(profile.github_url, "github");
    // Street address, never a second line (apartment, suite, unit).
    // Also "Mailing Address", "Home address", "Address Line 1" (an Ashby form, 2026-11-30); never an email address.
    if (
      (/^(street )?address( line 1)?$|^street$|street address|residence address|^address\b|\b(mailing|home|residential|current|permanent|postal|physical|legal)( legal)? address\b|\baddress line( 1| one)?\b/.test(q)) &&
      !/e-?mail|line\s*2|address2|apartment|\bapt\b|suite|\bunit\b|\bip address\b|\bweb\b|\burl\b/.test(q) &&
      !choice
    ) {
      return answer(profile.address, "address");
    }
    if (/zip|postal/.test(q)) return answer(profile.postal_code, "postalCode");
    if (/^city$|city of residence|^city\b|what city/.test(q) && !/state/.test(q)) return answer(profile.city, "city");
    if (/^state\b|state\/province|state of residence|^province|what state/.test(q)) return answer(profile.state, "state", []);
    if (/^country\b|country of residence|what country|phone country/.test(q)) {
      return text(profile.state)
        ? answer("United States", "country", ["United States +1", "United States of America", "USA", "US", "U.S.", "Other"])
        : null;
    }
    if (/location|where are you (currently )?(located|based)|city and state|city,? state|city ?\/ ?state|\bwhich city\b|where do you (currently )?(live|reside)/.test(q) && !/relocat|plan to reside|hiring geograph/.test(q)) {
      const city = text(profile.city);
      const state = text(profile.state);
      const place = [city, state].filter(Boolean).join(", ");
      if (!place) return null;
      const alts = [city, state && city ? `${city}, ${state}, United States` : "", state && city ? `${city}, ${state}, USA` : ""].filter(Boolean);
      // A list of metro areas without the city (altv): a Bay Area city's San Francisco Bay Area, else San Francisco.
      // (Never the state alone: "California, United States" is the guess a site makes without the city.)
      if (window.BetarRules?.bayArea?.(city)) alts.push("San Francisco Bay Area", "SF Bay Area", "Bay Area", "San Francisco, California", "San Francisco, CA", "San Francisco");
      return answer(place, "location", alts);
    }
    if (/\b(school|university|college)\b/.test(q) && !/high school/.test(q)) return schoolAnswer(edu.school, edu.schoolPlace);
    if ((/^degree$|degree name|degree type/.test(q) || style === "degree" || (DEGREE_Q.test(q) && !NOT_DEGREE.test(q))) && edu.degree) return answer(edu.degree, "degree", degreeAlternatives(edu.degree));
    if (/field of study|major|discipline|concentration/.test(q) && edu.major) return answer(edu.major, "major");
    return null;
  }

  const PLACEHOLDER_RE = /^<<[^>]+>>$/;

  /** Plain text from a Built Resume JSON field (string or { text }). Drops <<placeholders>>. */
  function jsonText(value) {
    let text = "";
    if (typeof value === "string") text = value.trim();
    else if (value && typeof value === "object" && "text" in value) text = String(value.text || "").trim();
    if (!text || PLACEHOLDER_RE.test(text)) return "";
    return text;
  }

  /** Numbered keys like experience_1, experience_2 (sorted by index). */
  function numberedEntries(obj, prefix) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
    return Object.keys(obj)
      .filter((key) => new RegExp(`^${prefix}_\\d+$`, "i").test(key))
      .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]))
      .map((key) => obj[key])
      .filter((entry) => entry && typeof entry === "object");
  }

  function experienceRole(entry) {
    return jsonText(entry?.role_title) || jsonText(entry?.title) || jsonText(entry?.job_title) || "";
  }

  function experienceCompany(entry) {
    // Prefer role_company.text — templates often leave company as <<Role-Company-N>>.
    return (
      jsonText(entry?.role_company) ||
      jsonText(entry?.company_name) ||
      jsonText(entry?.employer) ||
      jsonText(entry?.company) ||
      ""
    );
  }

  function experienceMeaningful(entry) {
    return Boolean(experienceCompany(entry) || experienceRole(entry));
  }

  function educationSchool(entry) {
    return jsonText(entry?.institution) || jsonText(entry?.school) || jsonText(entry?.university) || jsonText(entry?.school_name) || "";
  }

  function educationDegree(entry) {
    return jsonText(entry?.degree) || jsonText(entry?.degree_name) || jsonText(entry?.degreeName) || "";
  }

  function educationMeaningful(entry) {
    return Boolean(educationSchool(entry) || educationDegree(entry));
  }

  /**
   * A degree's other names on a list ("Bachelor of Science" → "Bachelor's Degree", "Bachelor's"…):
   * a Profile's own wording rarely matches the form's options word for word.
   */
  function degreeAlternatives(degree) {
    const d = text(degree).toLowerCase();
    if (/bachelor|\bb\.?\s?(s|a|sc|eng|tech)\b\.?|undergraduate/.test(d)) return ["Bachelor's Degree", "Bachelor's", "Bachelors", "Bachelor", "Bachelor of Science", "Bachelor of Arts", "BS", "BA"];
    if (/master|\bm\.?\s?(s|a|sc|eng|tech)\b\.?|\bmba\b/.test(d)) return ["Master's Degree", "Master's", "Masters", "Master", "Master of Science", "MBA", "MS"];
    if (/ph\.?\s?d|doctor/.test(d)) return ["Doctorate", "Doctor of Philosophy (Ph.D.)", "Ph.D.", "PhD", "Doctoral Degree"];
    if (/associate/.test(d)) return ["Associate's Degree", "Associate's", "Associate"];
    return [];
  }

  /**
   * altv's degree question: "Degree Type", "Highest degree earned", "What is your highest level of
   * completed education?", "Education level" — not its field, dates, or "do you have a … degree?".
   */
  const DEGREE_Q =
    /^(highest )?degree( (type|level|obtained|earned|received|attained|completed|achieved|held|name|title))?\b|\b(type|level) of degree\b|\bhighest (level of )?(completed )?(education|degree|qualification|educational|academic)|\b(education|educational|academic) (level|attainment)\b|\blevel of (education|study|schooling)\b/;
  const NOT_DEGREE = /\b(field|major|discipline|area|subject|concentration|speciali[sz]ation|minor|gpa|date|year|month|in progress|pursuing|expected)\b|fluen|proficien|\b(do|are|will) you\b/;

  /** Education dates: studies start in September and end in May (the usual US school year). */
  const EDUCATION_START_MONTH = { value: "September", alternatives: ["Sep", "Sept", "09", "9"] };
  const EDUCATION_END_MONTH = { value: "May", alternatives: ["05", "5"] };

  /** The first and last four-digit years in some text ("2012 - 2016", "Sep 2012", "2016"). */
  function yearsIn(...texts) {
    const years = texts.flatMap((item) => String(item ?? "").match(/\b(19|20)\d{2}\b/g) || []);
    return years.length ? { start: years.length > 1 ? years[0] : "", end: years[years.length - 1] } : { start: "", end: "" };
  }

  const MONTH_NUM = {
    january: "01",
    february: "02",
    march: "03",
    april: "04",
    may: "05",
    june: "06",
    july: "07",
    august: "08",
    september: "09",
    october: "10",
    november: "11",
    december: "12",
  };

  function monthSpec(name, fallback) {
    const raw = text(name);
    if (!raw) return fallback;
    return { value: raw, alternatives: [raw.slice(0, 3), MONTH_NUM[raw.toLowerCase()] || ""].filter(Boolean) };
  }

  function monthNumberFor(name, fallbackNumber) {
    const raw = text(name).toLowerCase();
    return MONTH_NUM[raw] || fallbackNumber;
  }

  /** "April 2019", "Apr 2019", "2019-04", "04/2019", "2019" → { month: "April", number: "04", year: "2019" }; "Present" → { present: true }. */
  function workDateParts(value) {
    const raw = text(value);
    if (!raw) return null;
    if (/^(present|current|now|today)$/i.test(raw)) return { present: true, month: "", number: "", year: "" };
    const names = Object.keys(MONTH_NUM);
    const year = (raw.match(/\b(19|20)\d{2}\b/) || [""])[0];
    let number = "";
    const word = names.find((name) => new RegExp(`\\b${name.slice(0, 3)}`, "i").test(raw));
    if (word) number = MONTH_NUM[word];
    else {
      const iso = raw.match(/\b(?:19|20)\d{2}[-/.](\d{1,2})\b/);
      const us = raw.match(/\b(\d{1,2})[-/.](?:19|20)\d{2}\b/);
      const m = Number((iso || us || [])[1] || 0);
      if (m >= 1 && m <= 12) number = String(m).padStart(2, "0");
    }
    const month = number ? names[Number(number) - 1].replace(/^\w/, (c) => c.toUpperCase()) : "";
    return year || month ? { present: false, month, number, year } : null;
  }

  /**
   * A Work Experience row's date field (altv: that job's own dates, never the availability date):
   * a month list ("April", "Apr", "04"), a year box, a whole date (MM/01/YYYY) or a MM/YYYY box. The
   * current job's end is left empty (the form's "I currently work here" says so). Null otherwise.
   */
  function experienceDateAnswer(question, entry, key) {
    const q = String(question.question || "").toLowerCase().replace(/\s+/g, " ").trim();
    const placeholder = String(question.placeholder || "").toLowerCase();
    const isStart = /^from\b|\bstart|\bbegin|\bbegan|\bjoined|\bhired/.test(q);
    const isEnd = !isStart && (/^to\b|\bend\b|\bend date|\bfinish|\bleft\b|\buntil\b|\bthrough\b/.test(q));
    if (!isStart && !isEnd) return null;
    const parts = workDateParts(isStart ? jsonText(entry.start_date) || jsonText(entry.startDate) : jsonText(entry.end_date) || jsonText(entry.endDate));
    if (!parts || parts.present) return null;
    if (/\bmonth\b/.test(q) || placeholder === "mm") {
      return parts.month ? { value: parts.month, alternatives: [parts.month.slice(0, 3), parts.number, String(Number(parts.number))], key: `${key}.month` } : null;
    }
    if (/\byear\b/.test(q) || placeholder === "yyyy" || question.element === "number") {
      return parts.year ? { value: parts.year, alternatives: [], key: `${key}.year` } : null;
    }
    if (!parts.year) return null;
    const mm = parts.number || "01";
    if (question.element === "date") return { value: `${mm}/01/${parts.year}`, alternatives: [`${parts.year}-${mm}-01`], key: `${key}.date` };
    if (/mm\s*\/\s*yyyy/.test(placeholder) || /^(from|to)$/.test(q) || question.element === "text") {
      return { value: `${mm}/${parts.year}`, alternatives: [parts.month ? `${parts.month} ${parts.year}` : parts.year], key: `${key}.date` };
    }
    return null;
  }

  /**
   * An education row's date field: start/end month + year from the education entry
   * (defaults: start September, end May). Handles month lists, year boxes, From / To
   * and whole dates. Null when the question isn't an education date (or the year isn't known).
   */
  function educationDateAnswer(question, years, key, months = {}) {
    const q = String(question.question || "").toLowerCase().replace(/\s+/g, " ").trim();
    const placeholder = String(question.placeholder || "").toLowerCase();
    const isStart = /\b(start|from|begin|began|enrol)/.test(q);
    const isEnd = /\b(end|to|graduat|finish|complet|expected)/.test(q) && !isStart;
    if (!isStart && !isEnd) return null;
    const month = isStart
      ? monthSpec(months.start, EDUCATION_START_MONTH)
      : monthSpec(months.end, EDUCATION_END_MONTH);
    const year = isStart ? years.start : years.end;
    const monthNumber = isStart
      ? monthNumberFor(months.start, "09")
      : monthNumberFor(months.end, "05");
    if (/\bmonth\b/.test(q) || placeholder === "mm") {
      return { value: month.value, alternatives: month.alternatives, key: `${key}.month` };
    }
    if (/\byear\b/.test(q) || placeholder === "yyyy" || question.element === "number") {
      return year ? { value: year, alternatives: [], key: `${key}.year` } : null;
    }
    if (!year) return null;
    if (question.element === "date") {
      return { value: `${monthNumber}/01/${year}`, alternatives: [], key: `${key}.date` };
    }
    if (/^(text)$/.test(question.element) || /mm|yyyy/.test(placeholder)) {
      return { value: `${monthNumber}/${year}`, alternatives: [], key: `${key}.date` };
    }
    return null;
  }

  /**
   * Experiences and educations from a Built Resume JSON string or object.
   * Counts only entries that have a company/title or school/degree.
   */
  function historyFromBuiltResume(raw) {
    let data = raw;
    if (typeof raw === "string") {
      try {
        data = JSON.parse(raw);
      } catch (_error) {
        return { experiences: [], educations: [], experienceCount: 0, educationCount: 0 };
      }
    }
    if (!data || typeof data !== "object") {
      return { experiences: [], educations: [], experienceCount: 0, educationCount: 0 };
    }

    const work = data.work_experience || data.workExperience || data.experience;
    let experiences = [];
    if (Array.isArray(work)) experiences = work.filter((entry) => entry && typeof entry === "object");
    else if (work && typeof work === "object") experiences = numberedEntries(work, "experience");
    experiences = experiences.filter(experienceMeaningful);

    const eduRoot = data.education;
    let educations = [];
    if (Array.isArray(eduRoot)) educations = eduRoot.filter((entry) => entry && typeof entry === "object");
    else if (eduRoot && typeof eduRoot === "object") {
      const numbered = numberedEntries(eduRoot, "education");
      if (numbered.length) educations = numbered;
      else if (eduRoot.education && typeof eduRoot.education === "object" && !Array.isArray(eduRoot.education)) {
        educations = [eduRoot.education];
      } else if (educationMeaningful(eduRoot) || eduRoot.heading) {
        // Flat single education block (institution / degree at this level).
        if (educationMeaningful(eduRoot)) educations = [eduRoot];
      }
    }
    educations = educations.filter(educationMeaningful);

    return {
      experiences,
      educations,
      experienceCount: experiences.length,
      educationCount: educations.length,
      experienceRole,
      experienceCompany,
      educationSchool,
      educationDegree,
      jsonText,
    };
  }

  /**
   * Answer a Work Experience / Education field from Built Resume JSON.
   * Uses question.section ("Work Experience 2", "Education 1") when present.
   */
  function answerFromBuiltResume(question, resumeJson) {
    if (!question || question.kind === "agreement" || question.element === "file") return null;
    const history = historyFromBuiltResume(resumeJson);
    if (!history.experienceCount && !history.educationCount) return null;

    const section = String(question.section || "");
    const q = String(question.question || "").toLowerCase().replace(/\s+/g, " ").trim();
    // "Current company": never from the tailored Resume (its first company is not the real one: the user,
    // 2026-12-02) — the Profile's own (application-autofill-profile.js) answers it.
    if (
      !section &&
      (/^current company$|^current employer$|^employer$/.test(q) ||
        /^(where|which company) (have you|did you|do you)( most recently| currently)? work(ed)?\??$|^(most recent|current|latest) (employer|company)( name)?\??$/.test(q))
    ) {
      return null;
    }
    // "Work Experience 2"; and a section with no number (Greenhouse's "Employment", the user 2026-12-02): the
    // first job on the Resume (its company, title, start month / year, "Current role").
    const expMatch =
      section.match(/(?:work experience|employment(?: history)?|experience|position|job|employer)\s*(\d+)/i) ||
      (/^(work experience|employment( history)?|work history|professional experience|experience)$/i.test(section.trim()) ? [section, "1"] : null);
    const eduMatch = section.match(/education\s*(\d+)/i);

    if (expMatch) {
      const entry = history.experiences[Number(expMatch[1]) - 1];
      if (!entry) return null;
      if (/job title|role title|^title$|position title/.test(q)) {
        const value = experienceRole(entry);
        return value ? { value, alternatives: [], key: "resume.experience.role" } : null;
      }
      if (/^company$|employer|organization|company name/.test(q)) {
        const value = experienceCompany(entry);
        return value ? { value, alternatives: [], key: "resume.experience.company" } : null;
      }
      if (/^location$|work location|job location|city and state/.test(q) && !/relocat/.test(q)) {
        const value = jsonText(entry.location) || jsonText(entry.company_location);
        return value ? { value, alternatives: [], key: "resume.experience.location" } : null;
      }
      if (/currently work|current(?:ly)? employ|i still work|present role|current (job|role|position|employer)/.test(q)) {
        const end = jsonText(entry.end_date) || jsonText(entry.endDate) || "";
        // The first job is the current one when the Resume gives no end (romva's Resume JSON has no dates).
        const current = end ? /present|current|now/i.test(end) : Number(expMatch[1]) === 1;
        return { value: current ? "Yes" : "No", alternatives: current ? ["I currently work here", "Current"] : [], key: "resume.experience.current" };
      }
      // Its own dates from the Profile's work history (the bridge adds them), in the box's own form.
      const dated = experienceDateAnswer(question, entry, "resume.experience");
      if (dated) return dated;
      if (/^from$|start date|start month|beginning/.test(q)) {
        const value = jsonText(entry.start_date) || jsonText(entry.startDate);
        return value ? { value, alternatives: [], key: "resume.experience.start" } : null;
      }
      if (/^to$|end date|end month|finish date/.test(q)) {
        const value = jsonText(entry.end_date) || jsonText(entry.endDate);
        if (!value || /present|current|now/i.test(value)) return null;
        return { value, alternatives: [], key: "resume.experience.end" };
      }
      if (/role description|description|responsibilit|summary|duties/.test(q)) {
        const bullets = entry.bullets && typeof entry.bullets === "object" ? entry.bullets : null;
        const lines = bullets
          ? Object.keys(bullets)
              .filter((key) => /^bullet_\d+$/i.test(key))
              .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]))
              .map((key) => jsonText(bullets[key]))
              .filter(Boolean)
          : [];
        const value = lines.length ? lines.map((line) => (line.startsWith("•") ? line : `• ${line}`)).join("\n") : jsonText(entry.role_summary);
        return value ? { value, alternatives: [], key: "resume.experience.description" } : null;
      }
      return null;
    }

    if (eduMatch) {
      const entry = history.educations[Number(eduMatch[1]) - 1];
      if (!entry) return null;
      if (/school|university|college|institution/.test(q)) {
        const value = educationSchool(entry);
        return value ? { value, alternatives: [], key: "resume.education.school" } : null;
      }
      if (/^degree$|degree name|degree type/.test(q)) {
        const value = educationDegree(entry);
        return value ? { value, alternatives: [], key: "resume.education.degree" } : null;
      }
      if (/field of study|major|discipline|concentration/.test(q)) {
        const value =
          jsonText(entry.field_of_study) ||
          jsonText(entry.major) ||
          jsonText(entry.discipline) ||
          jsonText(entry.relevant_coursework) ||
          "";
        return value ? { value, alternatives: [], key: "resume.education.field" } : null;
      }
      if (/\bgpa\b|overall result|grade point/.test(q)) {
        const value = jsonText(entry.gpa) || jsonText(entry.overall_result) || jsonText(entry.grade);
        return value ? { value, alternatives: [], key: "resume.education.gpa" } : null;
      }
      const span = yearsIn(
        jsonText(entry.start_date) || jsonText(entry.startDate) || jsonText(entry.start_year) || "",
        jsonText(entry.end_date) || jsonText(entry.endDate) || jsonText(entry.end_year) || jsonText(entry.graduation_date) || jsonText(entry.graduation_year) || "",
        jsonText(entry.dates) || jsonText(entry.date) || jsonText(entry.duration) || jsonText(entry.year) || "",
      );
      return educationDateAnswer(question, span, "resume.education");
    }

    return null;
  }

  window.JobStrikeProfileAnswers = {
    answerFromProfile,
    answerFromBuiltResume,
    historyFromBuiltResume,
    formatPhone: formatAtsPhone,
    hasSeparatePhoneCountryCode,
    EEO_WORDINGS,
    DECLINE,
  };
})();
