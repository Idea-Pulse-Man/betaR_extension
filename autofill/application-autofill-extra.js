/**
 * Manual questions the Application Autofill scanner missed. Treated as text-box fields for
 * AutoGen; answers stay in the dialog (there is no page control to fill).
 */
(function () {
  function makeExtraQuestion(text, id = `extra-${Date.now()}`) {
    const question = String(text || "").replace(/\s+/g, " ").trim();
    if (!question) return null;
    return {
      id,
      question,
      required: false,
      element: "text",
      answerStyle: "text",
      options: [],
      maxLength: null,
      placeholder: "",
      kind: "question",
      extra: true,
      currentValue: "",
      choices: [],
      choiceCount: 0,
      choicesRead: true,
    };
  }

  /** Keep manually added extras when the page is scanned again. */
  function withExtras(scanned, previous) {
    const extras = (previous || []).filter((question) => question.extra);
    const ids = new Set((scanned || []).map((question) => question.id));
    return [...(scanned || []), ...extras.filter((question) => !ids.has(question.id))];
  }

  /** AutoGen payload shape for an extra: same as a text box. */
  function promptShape(question) {
    if (!question) return null;
    return {
      id: question.id,
      question: question.question,
      required: Boolean(question.required),
      element: question.element || "text",
      answerStyle: question.answerStyle || "text",
      options: Array.isArray(question.options) ? question.options : [],
      maxLength: question.maxLength ?? null,
      placeholder: question.placeholder || "",
      answer: "",
    };
  }

  window.JobStrikeAutofillExtra = { makeExtraQuestion, withExtras, promptShape };
})();
