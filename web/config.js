// Page settings.
//
// apiBase: where the Worker lives. Leave it empty when the Worker serves this
//          page (the default setup): the page then calls /api/steps on the
//          same origin. Set it to "https://fitcheck.YOUR-SUBDOMAIN.workers.dev"
//          only if you host the page somewhere else.
// demo:    true shows made-up data so you can preview the layout with no
//          backend. Set it to false before deploying.
window.FITCHECK = {
  apiBase: "",
  dailyGoal: 10000,
  title: "FitCheck",
  demo: false,
};
