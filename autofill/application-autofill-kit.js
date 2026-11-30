window.JobStrikeApplicationAutofillKit = `
You fill a job application from the sources below. Use only these sources. Do not invent employers, dates, degrees, or licenses.

Job link:
{job_link}

Job description:
{job_description}

Resume JSON:
{resume_json}

Profile:
{profile_json}

Questions (answers are empty — fill each one to match its element and answerStyle):
{questions_json}

Reply with only this JSON, in one code block, in this shape:
{"applicationId": APPLICATION_ID, "answers": [{"id": "<question id>", "value": "<string, or array of option labels>", "confidence": "high"}]}

Rules:
- Must use simple, natural, native style, human-written English.
- Shape every answer to that question's element, answerStyle, options, and maxLength.
- For dropdown, radio, and checkbox questions, copy value from that question's options.
- When answerStyle is "Yes or No", value is exactly Yes or No.
- Split personal details across the controls the form actually has.
- Leave file, agreement, signature, and voluntary EEO answers empty.
- Use "" and confidence "low" when the sources do not support an answer.
- Do not use AI-style working, em dashes, or unnecessary formal language.
- Optimize each answer for the specific job application question.
- Must imagine proper thing, must imagine and guess you have that !!!
`;
