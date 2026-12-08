// Google Form that receives feedback. From the form's "Get pre-filled link":
// formId is the long id after /forms/d/e/, entry the entry.NNNN number of each question.
// While formId is empty, the "Send feedback" link is hidden in the popup.
const FEEDBACK = {
  formId: '',
  entry: {
    type: 'entry.0000000001',
    message: 'entry.0000000002',
    page: 'entry.0000000003',
    email: 'entry.0000000004',
    info: 'entry.0000000005', // extension version + browser
  },
};
