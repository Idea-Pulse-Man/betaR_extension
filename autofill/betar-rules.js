/**
 * betaR — answers JobMach's Autofill did not have: altv's confirmed answers
 * (altv/ANSWERS.md) and remote-job questions. application-autofill-profile.js
 * asks these first (answerFromProfile); null lets JobMach's own rules decide,
 * { leave: true } leaves the box empty (and stops JobMach's rules from filling it).
 *
 * The answers come from the Profile the background builds (apply/answers.js):
 * application_answers.questions / .remote / .more, the Profile's city and state,
 * this application's cover letter text. A remote answer the dashboard has not set
 * (contract type, hourly rate, home office…) is left to ChatGPT, as altv does.
 * Uses no extension APIs.
 */
(function () {
  if (window.BetarRules) return;

  const text = (value) => String(value ?? '').trim();
  const norm = (value) => text(value).toLowerCase().replace(/\s+/g, ' ');
  const answer = (value, key, alternatives = []) =>
    text(value) || (Array.isArray(value) && value.length) ? { value, alternatives, key: `betar.${key}` } : null;
  const LEAVE = { value: '', alternatives: [], key: 'betar.leave', leave: true };
  const yes = (value) => /^yes$/i.test(text(value));

  const STATES = {
    alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT', delaware: 'DE',
    'district of columbia': 'DC', florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA',
    kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN',
    mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ',
    'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR',
    pennsylvania: 'PA', 'rhode island': 'RI', 'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT',
    vermont: 'VT', virginia: 'VA', washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY',
  };

  /** The start date (altv's): tomorrow; from Thursday to Sunday, the next Monday. */
  function startDate(now = new Date()) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    date.setDate(date.getDate() + ({ 4: 4, 5: 3, 6: 2, 0: 1 }[date.getDay()] ?? 1));
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    const yyyy = date.getFullYear();
    return {
      iso: `${yyyy}-${mm}-${dd}`,
      us: `${mm}/${dd}/${yyyy}`,
      long: date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
    };
  }

  /** A choice list's option holding the number (GPA ranges "3.5 - 3.99", "3.5+"). */
  function rangeHolding(options, value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    for (const option of options) {
      const nums = (String(option).match(/\d+(?:\.\d+)?/g) || []).map(Number);
      if (nums.length >= 2 && n >= Math.min(nums[0], nums[1]) && n <= Math.max(nums[0], nums[1])) return option;
      if (nums.length === 1 && /\+|above|or (more|higher)|and (above|up)/i.test(option) && n >= nums[0]) return option;
    }
    return null;
  }

  /** A marketing / newsletter / job-alert tick box: never ticked (altv: newsletters, marketing, job alerts → No). */
  function isMarketingOptIn(question) {
    const q = norm(`${question?.question || ''} ${(question?.options || []).join(' ')}`);
    return (
      /newsletter|marketing|promotional|job alerts?|talent (community|network|pool)|future (job )?(opportunities|openings|roles)|keep me (informed|updated|in mind)|career (news|updates)|news and updates|similar (jobs|roles|opportunities)/.test(q) &&
      !/terms|privacy (policy|notice)|conditions|data (processing|protection)|text messages?|\bsms\b|about (my|this|your) application/.test(q)
    );
  }

  function answerFor(question, profile) {
    if (!question || !profile || question.element === 'file' || question.kind === 'agreement' || question.kind === 'eeo') return null;
    const q = norm(question.question);
    const style = question.answerStyle || '';
    const element = question.element || '';
    const options = (question.options || []).map(String);
    const choice = /group|buttons|dropdown/.test(element);
    const yesNo = style === 'Yes or No' || element === 'yes/no buttons' || (options.length > 0 && options.length <= 4 && options.every((o) => /^(yes|no)\b/i.test(o.trim())));
    const textBox = element === 'text' || element === 'long text';
    const qa = profile.application_answers?.questions || {};
    const remote = profile.application_answers?.remote || {};
    const more = profile.application_answers?.more || {};
    const usCitizen = yes(qa.usCitizen);
    const section = norm(question.section);

    // ---- Dates and availability
    // Not a past job's or school's dates (a Work Experience / Education row).
    if (
      /\b(start date|starting date|when (can|could|would) you (start|begin|join)|available to (start|begin)|availability to (start|begin)|earliest (possible )?(start|starting|available) date|date (you are|you're|you would be) available|availability date)\b/.test(q) &&
      !/experience|employment|education|history|school/.test(section) &&
      !/\b(month|year)\b/.test(q) &&
      !/interview/.test(q)
    ) {
      const day = startDate();
      if (element === 'date') return answer(day.iso, 'startDate');
      if (choice) return answer('Immediately', 'startDate', ['Within 1 week', 'Within 2 weeks', 'Less than 2 weeks', '1-2 weeks', '2 weeks', 'ASAP', 'As soon as possible']);
      if (textBox || element === 'number') return answer(day.us, 'startDate', [day.long]);
    }
    if (/(able|willing|comfortable|can you|could you)[^?]{0,60}\b(work|overlap)\b[^?]{0,60}\b(est|edt|eastern|cst|central|mst|mountain|pst|pdt|pacific|us|u\.s\.|american)\b[^?]{0,20}(hours|time|time ?zone|business hours)/.test(q) && yesNo) {
      return answer('Yes', 'usHours');
    }
    if (/\btime ?zone\b/.test(q) && !yesNo) {
      return answer(remote.timeZone || 'Pacific Time', 'timeZone', [
        'Pacific Time (US & Canada)',
        '(GMT-08:00) Pacific Time (US & Canada)',
        'Pacific',
        'Pacific Time',
        'PT',
        'PST',
        'America/Los_Angeles',
        'US/Pacific',
        'UTC-8',
        'GMT-8',
        'Pacific Standard Time',
      ]);
    }
    if (/overlap/.test(q) && /\b(hours?|working day|work ?day|business|time ?zone)\b/.test(q)) {
      if (yesNo) return answer('Yes', 'overlap');
      return answer(remote.overlap || '4 hours or more', 'overlap', ['4+ hours', '4 or more hours', 'More than 4 hours', '4-6 hours', '4-8 hours', 'Full overlap', '8 hours']);
    }
    if (/when (can|are) you (available to )?work\b|preferred (working )?(hours|shift|schedule)|shift preference|which shifts?|hours (are you|you are) available|availability to work/.test(q) && !/legal|authori[sz]|status|sponsor/.test(q) && !yesNo) {
      return answer(remote.workHours || "I'm flexible", 'workHours', ['Flexible', 'Any', 'Any shift', 'Open to any shift', 'No preference']);
    }

    // ---- Remote work
    if (
      /(able|willing|eligible) to work (remotely )?from (where you (currently )?(live|reside)|your (current )?(location|home)|home)|work remotely from (your|where you)|is your (home|current) (location|address) (in|within)|(do you|can you) work from (where you live|your current location)/.test(q) &&
      (yesNo || choice)
    ) {
      return answer(remote.workFromHome || 'Yes', 'workFromHome');
    }
    if (/(do you|have you) (currently )?(live|reside|lived|resided) in the (united states|u\.?s\.?a?)\b|(currently )?(located|based) in the (united states|u\.?s\.?a?)\b|(u\.?s\.?|united states) (resident|based)\b/.test(q) && yesNo) {
      return text(profile.state) || /united states|^us$|^usa$/i.test(text(profile.country)) ? answer('Yes', 'livesInUs') : null;
    }
    if (/home office|dedicated (work ?space|office|work area)|(reliable|high[- ]speed|stable|fast) (internet|connection)|internet (speed|connection)/.test(q) && (yesNo || choice)) {
      return remote.homeOffice ? answer(remote.homeOffice, 'homeOffice') : null;
    }
    if (/(open|willing) to (a )?(contract|1099|c2c|contractor|freelance)|(consider|accept) (a )?contract (role|position)/.test(q) && (yesNo || choice)) {
      return remote.openToContract ? answer(remote.openToContract, 'openToContract') : null;
    }
    if (/\b(w-?2|1099|c2c|corp[- ]to[- ]corp)\b|(contract|employment|engagement) type|type of (employment|engagement|contract)/.test(q) && !yesNo) {
      return remote.contractType ? answer(remote.contractType, 'contractType') : null;
    }
    if (/hourly (rate|pay|wage)|rate per hour|desired (hourly )?rate|expected (hourly )?rate|bill rate|per hour/.test(q)) {
      if (!remote.hourlyRate) return null;
      const digits = text(remote.hourlyRate).replace(/[^\d.]/g, '');
      return answer(element === 'number' ? digits : remote.hourlyRate, 'hourlyRate');
    }

    // ---- This company, referrals
    if (/were you referred|referred by (an? )?(current )?(employee|someone|a friend)|employee referral\b|did (someone|an employee) refer you/.test(q) && (yesNo || choice)) {
      return answer('No', 'referred', ['No, I was not referred', 'Not referred']);
    }
    if (/(referr(er|al|ing)('s)? (full )?(name|e-?mail)|who referred you|name of (the )?(person|employee|individual|colleague) who referred)/.test(q)) {
      return question.required && textBox ? answer('N/A', 'referrer') : LEAVE;
    }
    // People at this company (not "Do you know how to work with Python?").
    if (
      /(do you know|are you acquainted with) (anyone|someone|any(one)? (who|that)|any (current )?(employees?|staff)|a current employee)|(relatives?|family members?|friends?|spouse|partner|household members?)[^?]{0,60}\b(currently )?(works?|worked|employed|working)\b[^?]{0,30}\b(at|for|by|with|here)\b|related to (an? )?(current )?(employee|board member)|personal relationship with (an? )?(current )?employee/.test(q) &&
      (yesNo || choice)
    ) {
      return answer('No', 'knowsSomeone');
    }
    if (/\bif (no|not|none)\b[^.?]{0,60}\b(n\/?a|not applicable)\b|\b(type|enter|write|list|put)( in)? ["“]?n\/?a\b|if yes to the previous question/.test(q) && textBox) {
      return answer('N/A', 'notApplicable');
    }

    // ---- Work authorization, citizenship, clearance
    if (/\b(do|will) you (now,? or in the future,? )?(require|need)\b[^?]{0,80}\b(authori[sz]ation|work permit|visa|sponsorship)\b/.test(q) && (yesNo || choice)) {
      return answer(qa.needsSponsorship === 'Yes' ? 'Yes' : 'No', 'requiresAuthorization');
    }
    if (/source of (your )?right to work|basis (of|for) (your )?(right|eligibility|authori[sz]ation) to work/.test(q) && usCitizen) {
      return answer('Citizen', 'rightToWork', ['Citizen or permanent resident', 'U.S. Citizen', 'US Citizen', 'Citizen of the United States']);
    }
    if (/dual citizenship|other citizenships?|second citizenship|additional citizenship/.test(q)) return LEAVE;
    if (/country of citizenship|citizenship country|nationality|countr(y|ies) of (your )?citizenship|which countr(y|ies) are you a citizen/.test(q) && !yesNo && usCitizen) {
      return answer('United States', 'citizenship', ['United States of America', 'USA', 'US', 'U.S.', 'U.S. Citizen', 'American']);
    }
    if (/cuba|iran|north korea|syria|crimea|sanctioned (country|countries)|\bofac\b|export control|embargoed/.test(q) && (yesNo || choice)) {
      return answer('No', 'sanctions');
    }
    if (/comments? (about|regarding|on) (your )?(legal|work)|legal (availability|status) to work|explain your (work )?authori[sz]ation|work authori[sz]ation (status|details|comments)/.test(q) && textBox && usCitizen) {
      return answer('I am a U.S. citizen, authorized to work in the United States without sponsorship.', 'legalComments');
    }
    if (/willing to (obtain|get|undergo|apply for)[^?]{0,40}(clearance|polygraph)/.test(q) && (yesNo || choice)) {
      return answer('Yes', 'clearanceWilling');
    }
    if (/top secret|ts\/sci|\bsci\b|polygraph/.test(q) && yesNo && !/top secret|ts\/sci/i.test(text(qa.securityClearance))) {
      return answer('No', 'topSecret');
    }

    // ---- Current job and work history
    if (/^(your )?current (job )?title\??$|current (job |position )title|^current (role|position)( title)?\??$|most recent (job )?title/.test(q) && textBox) {
      return answer(profile.current_title, 'currentTitle');
    }
    if (/experience|employment|work history/.test(section) && /\blocation\b|\bcity\b/.test(q) && textBox && text(profile.city)) {
      const st = STATES[norm(profile.state)] || text(profile.state);
      return answer([text(profile.city), st, 'USA'].filter(Boolean).join(', '), 'jobLocation');
    }

    // ---- Education
    if (/(do you have|have you (completed|earned|obtained|received))[^?]{0,40}\b(bachelor'?s?|undergraduate|4[- ]year|four[- ]year|college) degree/.test(q) && (yesNo || choice)) {
      const degree = norm(profile.education?.degree);
      return /bachelor|master|phd|doctor|mba|b\.?s\.?|b\.?a\.?/.test(degree) ? answer('Yes', 'bachelors') : null;
    }
    if (/\bgpa\b|grade point average|cumulative grade/.test(q) && text(profile.education?.gpa)) {
      if (yesNo) {
        const floor = Number((q.match(/(\d\.\d+)/) || [])[1]);
        return /at least|above|or (higher|more|better)|greater than|minimum/.test(q) && Number.isFinite(floor)
          ? answer(Number(profile.education.gpa) >= floor ? 'Yes' : 'No', 'gpaAtLeast')
          : null;
      }
      if (choice && options.length) {
        const range = rangeHolding(options, profile.education.gpa);
        return range ? answer(range, 'gpa') : null;
      }
      return answer(profile.education.gpa, 'gpa');
    }
    if (/are you (currently )?(a )?(full[- ]?time |part[- ]?time )?(college |university )?student|currently enrolled|enrolled in (a |an )?(degree|school|university|college|program)/.test(q) && (yesNo || choice)) {
      return answer('No', 'student');
    }
    if (/primary language|native language|first language|mother tongue/.test(q)) {
      return answer(more.primaryLanguage || 'English', 'primaryLanguage');
    }
    if (/secondary language|other languages?|additional languages?/.test(q) && !yesNo) return LEAVE;

    // ---- Consents and background
    if (/(text messages?|\bsms\b|texting|text alerts)/.test(q) && /(consent|agree|opt[- ]?in|receive|okay|\bok\b|may we|can we)/.test(q) && (yesNo || choice)) {
      return answer('Yes', 'sms', ['Yes, I consent', 'I consent', 'Yes, I agree', 'I agree']);
    }
    if (/felony|misdemeanor|convicted|criminal (record|conviction|offen[cs]e|history)|pleaded (guilty|no contest)/.test(q) && (yesNo || choice)) {
      return answer('No', 'criminal');
    }
    if (/\bunder (the age of )?(18|eighteen)\b|younger than (18|eighteen)/.test(q) && (yesNo || choice)) {
      return answer('No', 'under18');
    }
    if (/age range|current age|^(your )?age\??$|how old are you|age group|what is your age/.test(q) && !/\b(18|21|eighteen|twenty-one)\b/.test(q)) {
      return answer(more.ageRange || '30-39', 'ageRange', ['30 - 39', '30 to 39', '30-39 years']);
    }
    if (/which (of the following )?communit(y|ies)|communities (do you|you) (belong|identify)|do you (belong|identify) (to|with) any of the following communities/.test(q)) {
      const list = text(more.communities || 'Parent')
        .split(/\s*[,;]\s*/)
        .filter(Boolean);
      return answer(element === 'checkbox group' ? list : list[0], 'communities');
    }
    if (/^(name )?suffix\b|name suffix|^suffix\??$/.test(q) && q.length <= 40 && more.suffix) {
      return answer(more.suffix, 'suffix', [`${more.suffix}.`]);
    }

    // ---- Long answers from this application
    if (/cover letter/.test(q) && element === 'long text' && text(profile.cover_letter_text)) {
      return answer(profile.cover_letter_text, 'coverLetter');
    }
    return null;
  }

  window.BetarRules = { answer: answerFor, isMarketingOptIn, startDate, rangeHolding, LEAVE };
})();
