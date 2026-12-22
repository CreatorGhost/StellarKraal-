'use strict';

// Adds indexes on frequently filtered collateral/loan columns.
// Consolidated from the legacy backend/src/db/migrations/002_add_query_indexes.sql
// script so there is a single migration directory and runner.

var dbm;
var type;
var seed;
var fs = require('fs');
var path = require('path');
var Promise;

exports.setup = function (options, seedLink) {
  dbm = options.dbmigrate;
  type = dbm.dataType;
  seed = seedLink;
  Promise = options.Promise;
};

function readSql(fileName) {
  var filePath = path.join(__dirname, 'sqls', fileName);
  return new Promise(function (resolve, reject) {
    fs.readFile(filePath, { encoding: 'utf-8' }, function (err, data) {
      if (err) return reject(err);
      resolve(data);
    });
  });
}

function splitStatements(sql) {
  // Drop comment lines first so a leading comment never hides a statement.
  return sql
    .replace(/^\s*--.*$/gm, '')
    .split(/;\s*(?:\r?\n|$)/)
    .map(function (statement) {
      return statement.trim();
    })
    .filter(function (statement) {
      return statement.length > 0;
    });
}

function runScript(db, fileName) {
  return readSql(fileName).then(function (sql) {
    var statements = splitStatements(sql);
    return statements.reduce(function (chain, statement) {
      return chain.then(function () {
        return db.runSql(statement);
      });
    }, Promise.resolve());
  });
}

exports.up = function (db) {
  return runScript(db, '20261201000000-add-query-indexes-up.sql');
};

exports.down = function (db) {
  return runScript(db, '20261201000000-add-query-indexes-down.sql');
};

exports._meta = {
  version: 1,
};
