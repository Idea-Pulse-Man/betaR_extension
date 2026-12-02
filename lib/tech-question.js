/**
 * betaR — is a form question a technical one? (the user, 2026-12-01: "only about tech question just
 * not save, betaR must answer about this with chatgpt").
 *
 * A technical question asks about the applicant's skills and work with technology: "How many years of
 * experience do you have with Python?", "Describe a distributed system you designed", "Rate your
 * proficiency in Kubernetes", "Have you built ETL pipelines on Snowflake?". Each job asks its own, so
 * its answer is never kept (Study, the Study button, Save to profile skip it; a saved or Q&A answer
 * for one is not used): ChatGPT answers it for every job from the job post and its Resume.
 *
 * Not technical: work authorization, location, pay, dates, EEO, education, links, consents, the
 * company, motivation — the questions the shared answers are for.
 *
 * A classic script: the Autofill's pages load it (the manifest), the background imports it
 * (globalThis.BetarTech). Uses no extension APIs.
 */
(function (root) {
  if (root.BetarTech) return;

  const norm = (value) => String(value ?? '').toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();

  /** Technologies, kinds of engineering work and tools. */
  const TECH_TERMS = new RegExp(
    String.raw`\b(python|java|javascript|typescript|golang|go ?lang|rust|c\+\+|c#|\.net|dotnet|ruby|rails|php|scala|kotlin|swift|objective-c|perl|bash|shell scripting|powershell|sql|nosql|postgres(ql)?|mysql|oracle db|sql server|mongo(db)?|dynamo(db)?|cassandra|redis|elasticsearch|opensearch|kafka|rabbitmq|spark|pyspark|hadoop|hive|flink|airflow|dbt|snowflake|databricks|bigquery|redshift|looker|tableau|power ?bi|aws|amazon web services|azure|gcp|google cloud|kubernetes|k8s|docker|containers?|helm|terraform|pulumi|cloudformation|ansible|chef|puppet|jenkins|github actions|gitlab|ci ?/ ?cd|devops|devsecops|mlops|sre|site reliability|linux|unix|react( native)?|angular|vue|svelte|next\.?js|node\.?js|express|nestjs|django|flask|fastapi|spring( boot)?|hibernate|graphql|grpc|rest(ful)? apis?|apis?|sdks?|microservices?|distributed systems?|event[- ]driven|message queues?|caching|concurrency|multithreading|machine learning|deep learning|\bml\b|\bai\b|artificial intelligence|gen(erative)? ?ai|llms?|large language models?|rag|retrieval[- ]augmented|prompt engineering|langchain|vector (databases?|stores?|search)|embeddings|nlp|natural language|computer vision|pytorch|tensorflow|keras|scikit|xgboost|hugging ?face|transformers|fine[- ]?tun\w*|model (training|serving|deployment)|feature engineering|data (pipelines?|engineering|warehous\w*|lakes?|modeling|modelling|science|analytics|platform|infrastructure)|etl|elt|streaming|real[- ]time|backend|back[- ]end|frontend|front[- ]end|full[- ]?stack|web (development|applications?)|mobile (development|apps?)|ios|android|flutter|embedded|firmware|fpga|verilog|rtos|cloud|serverless|lambda|security|cyber ?security|penetration testing|soc 2|iam|oauth|networking|tcp/ip|blockchain|solidity|web3|smart contracts?|salesforce|apex|servicenow|sap|workday (integrations?|hcm)|netsuite|dynamics 365|excel|vba|figma|git|unit test\w*|test automation|selenium|cypress|playwright|qa automation|performance (testing|tuning)|load testing|observability|monitoring|datadog|prometheus|grafana|splunk|algorithms?|data structures?|system design|software (architecture|design|engineering|development)|architect\w*|infrastructure|scalab\w*|high[- ]availability|low[- ]latency|payments?|fintech|ledger|billing systems?|compilers?|operating systems?|kernel|gpu|cuda|hpc|robotics|ros|computer graphics|game engine|unity|unreal|3d|hl7|fhir|edi|codebases?|code|agents?|agentic|dashboards?|analytics|sql queries|data analysis|forecastw*|predictive|decision[- ]support|metrics|rate limit\w*|load balanc\w*|databases?|schemas?|sharding|replication|latency|throughput|debugging|refactor\w*|production (systems?|incidents?|issues?|traffic)|programming|coding|code reviews?|open[- ]source|tech(nical)? stack|stack)\b`,
  );
  /** How a technical question asks. */
  const ASKS = /\b(how often|how much (of your )?time|percentage of (your )?time|enjoy|spend\w*|write|writing|experience|experienced|expertise|proficien\w*|familiar\w*|knowledge|skills?|skilled|worked (with|on|in)|hands[- ]on|built|build|building|designed|design|architected|implemented|implement|deployed|deploy|developed|develop|shipped|debugged|optimi[sz]ed|scaled|migrated|maintained|led|years|rate|rating|level|describe|tell us|walk us|explain|share|example|project|comfortable|confident|strong|expert|used|use|using|work(ed)? with|approach|how would you|how do you|what is your)\b/;
  /** Plainly technical whatever the wording. */
  const ALWAYS = /\b(technical (question|assessment|challenge|experience|skills?|background|depth)|coding (challenge|exercise|test|assessment)|system design|programming languages?|tech(nical)? stack|which (languages|frameworks|tools|technologies|databases|clouds?)|what (languages|frameworks|tools|technologies|databases|clouds?))\b/;
  /** The shared answers' questions: never technical, even when they name a technology. */
  const NOT_TECH =
    /authori[sz]|sponsor|\bvisa\b|citizen|nationalit|clearance|polygraph|relocat|commut|on[- ]?site|hybrid|in[- ]office|in[- ]person|\btravel|salary|compensation|\bpay\b|\bwage|hourly rate|expected rate|start date|\bstart\b.*\b(date|work)|notice period|availab|when can you|hear about|how did you (hear|find|learn)|referr|\bgender|\bsex\b|\brace\b|ethnic|hispanic|veteran|disabilit|pronoun|transgender|sexual orientation|felony|convict|criminal|background check|drug|\bage\b|18 years|over 18|degree|\bgpa\b|school|universit|college|education|field of study|\bmajor\b|linkedin|github url|portfolio|website|\burl\b|e-?mail|phone|(street|mailing|home|residential) address|^address|\bcity\b|\bstate\b|country|zip|postal|time ?zone|consent|\bagree|privacy|terms|\bsms\b|text messages?|employed by|worked (here|for us|at \w+ before)|former employee|relatives|family|know anyone|non[- ]?compete|why (do|would) you want|why are you interested|why (this|our) (company|role)|interest(ed)? in (this|our|joining)|cover letter|resume|\bcv\b|signature|today's date|legal name|first name|last name|full name|preferred name|current (company|employer|title)|job title|how many hours|full[- ]time|part[- ]time|contract (role|position|work|basis|to hire|employee)|open to contract|w-?2|1099|c2c|\benglish\b|(spoken|primary|native|first|second|other|additional) languages?\b/;

  /**
   * True for a technical question. `question`: the Autofill's question ({ question, kind, element }) or
   * its words. Agreements, EEO, uploads and passwords never are.
   */
  function isTech(question) {
    const item = question && typeof question === 'object' ? question : { question };
    if (item.kind && item.kind !== 'question') return false;
    if (['file', 'password'].includes(item.element)) return false;
    const q = norm(item.question);
    if (q.length < 6) return false;
    if (ALWAYS.test(q)) return true;
    if (NOT_TECH.test(q)) return false;
    return TECH_TERMS.test(q) && ASKS.test(q);
  }

  root.BetarTech = { isTech };
})(typeof window !== 'undefined' ? window : globalThis);
