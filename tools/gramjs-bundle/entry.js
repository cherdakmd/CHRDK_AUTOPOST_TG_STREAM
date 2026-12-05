// Точка входа браузерной сборки GramJS для CHRDK OBS Dock.
import { Buffer } from 'buffer';
if (!globalThis.Buffer) globalThis.Buffer = Buffer;
const { TelegramClient, Api, Logger } = require('telegram');
const { StringSession } = require('telegram/sessions');
const { CustomFile } = require('telegram/client/uploads');
const { PromisedWebSockets } = require('telegram/extensions/PromisedWebSockets');
const { LogLevel } = require('telegram/extensions/Logger');
const { HTMLParser } = require('telegram/extensions/html');
const bigInt = require('big-integer');
globalThis.ChrdkGram = { TelegramClient, Api, Logger, LogLevel, StringSession, CustomFile, PromisedWebSockets, HTMLParser, Buffer, bigInt, version: '2.26.22' };
