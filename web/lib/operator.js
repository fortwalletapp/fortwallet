'use strict';
// The operator's own page (counters, reports, the switch that stops the payments by tweet) is not published: nobody needs it to run or to
// read this wallet, it never holds a key, and it cannot move anybody's money. This small file stands in for it. Same functions, no operator.
const metrics = () => ({ middleware: (req, res, next) => next() });
const adminLogins = () => new Set();
const mountAdmin = () => ({ isAdmin: () => false });

module.exports = { metrics, adminLogins, mountAdmin };
