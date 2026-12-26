/**
 * What keeps a connector off the computer it runs on: a few lines its Node
 * runs before its file.
 *
 * Node 24's permission model leaves the network open, and that is more than
 * websites (measured 2026-12-25 on 24.22, on a Mac and on Windows): a
 * confined connector could connect to any port of this computer and to any
 * local socket or named pipe. The board is on one of those ports and asks a
 * local program for nothing, so a connector could have sent an agent a
 * message or answered its own permission prompt; Docker's socket is another,
 * and hands out the whole disk. Either way the confinement was worth nothing.
 *
 * So every connection a Node program makes (net, tls, http, https, http2,
 * fetch, WebSocket) goes through net.Socket.prototype.connect, and that is
 * replaced here, once, before the connector's own file is read:
 *   - a path (a local socket, a named pipe) is refused;
 *   - an address of this computer is refused by Node's own BlockList, which
 *     Node asks after a name is looked up, so a name that leads here is
 *     refused too (127.0.0.0/8, ::1, 0.0.0.0, and each address the computer
 *     has on its networks, read at every connection since they change).
 * A datagram (dgram) does not go that way: its send and connect are given the
 * same list where Node keeps a socket's own (desktop-dev found it open).
 * Node reads the list after connect() has returned, so it is a fixed value on
 * the socket (core-windows swapped it in between). What the lines below use of
 * JavaScript's own is taken before the connector's file is read, and called
 * without `.call`, an array's iterator or `find`: a connector that changed
 * one of those for the length of a call got through (desktop-dev).
 * Another computer on the person's network is not refused: that is where a
 * self-hosted service is.
 *
 * Nor do Node's permissions hold a signal (QA, 0.20.2, measured through
 * connectorCommand and deskServer): process.kill and process._kill ended any
 * program of the person's, the host, the board and the app among them, and
 * process._debugProcess had another Node open its debugger. All four are
 * held here and refuse every pid but the connector's own, which a program
 * may signal on its way out (the exit libraries do). Its own is the number
 * read here, compared as it is: 0 and a negative one name a group, the
 * host's with it.
 *
 * It is JavaScript in the connector's own process, so it is what the
 * permission model is, a seat belt: code written to get round it may, and
 * review reads for that. No screen and no document promises more.
 *
 * This file is the add-ons repository's tools/addon-guard.mjs, byte for byte
 * (test/smoke.mjs), so an add-on is tried there as it is run here.
 */
const SOURCE = `
const net = require("node:net"), dgram = require("node:dgram"), os = require("node:os"), { runMain } = require("node:module");
const connect = net.Socket.prototype.connect, normal = net._normalizeArgs, { BlockList } = net;
const { check, addSubnet, addAddress } = BlockList.prototype, addresses = os.networkInterfaces, { apply } = Reflect, { isArray } = Array;
const { defineProperty, freeze, getOwnPropertySymbols, values } = Object;
const probe = dgram.createSocket("udp4"), state = getOwnPropertySymbols(probe).find((s) => s.description === "state symbol");
probe.close();
const list = freeze({ __proto__: null, check: (address, family) => {
  const here = new BlockList(), nets = values(addresses());
  apply(addSubnet, here, ["127.0.0.0", 8, "ipv4"]);
  apply(addSubnet, here, ["0.0.0.0", 8, "ipv4"]);
  apply(addAddress, here, ["::1", "ipv6"]);
  apply(addAddress, here, ["::", "ipv6"]);
  for (let i = 0; i < nets.length; i++) for (let j = 0; j < nets[i].length; j++) apply(addAddress, here, [nets[i][j].address, nets[i][j].family === "IPv6" ? "ipv6" : "ipv4"]);
  return apply(check, here, [address, family]);
} });
const hold = (of, name, value) => defineProperty(of, name, { __proto__: null, value, writable: false, configurable: false });
defineProperty(net.Socket.prototype, "connect", { writable: false, configurable: false, value: function (...args) {
  const given = isArray(args[0]) ? args[0] : normal(args), options = { ...given[0] };
  if (options.path) return this.destroy(Object.assign(new Error("An add-on can't connect to a local socket"), { code: "ERR_ACCESS_DENIED" }));
  hold(this, "blockList", list);
  return apply(connect, this, [options, given[1]]);
} });
for (const name of ["send", "connect"]) {
  const its = dgram.Socket.prototype[name];
  defineProperty(dgram.Socket.prototype, name, { writable: false, configurable: false, value: function (...args) {
    hold(this, state, this[state]);
    hold(this[state], "sendBlockList", list);
    return apply(its, this, args);
  } });
}
const { kill, _kill, pid: me } = process, { assign } = Object, Failure = Error;
const signal = (send) => function (pid, sig) {
  if (pid !== me || !send) throw assign(new Failure("An add-on can't signal another program"), { code: "ERR_ACCESS_DENIED" });
  return apply(send, process, [pid, sig]);
};
hold(process, "kill", signal(kill));
hold(process, "_kill", signal(_kill));
for (const name of ["_debugProcess", "_debugEnd"]) hold(process, name, signal(null));
for (const name of ["require", "module", "exports", "__filename", "__dirname"]) delete globalThis[name];
runMain(process.argv[1]);
`;

/**
 * The end of a connector's command line: the lines above, then its file as
 * Node itself would run it. Not `--import`, which has Node read a plain .js
 * file as a module and broke one that calls `require` (measured the same
 * day), and not `--require`, which needs a file of ours that the connector
 * may read, and the app packs this one where a plain Node reads nothing.
 */
export const guarded = (file) => ['-e', SOURCE, '--', file];
