export default {
  extends: ["stylelint-config-recommended"],
  rules: {
    // Styles are grouped by feature across files, so source order is not specificity order.
    "no-descending-specificity": null,
  },
};
