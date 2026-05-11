import process from 'node:process';
import path from 'node:path';
import test from 'ava';
import esmock from 'esmock';

const createConfigStore = () => {
	const stores = [];

	class ConfigStore {
		constructor(name, defaults) {
			this.name = name;
			this.values = new Map(Object.entries(defaults));
			stores.push(this);
		}

		get(key) {
			return this.values.get(key);
		}

		set(key, value) {
			this.values.set(key, value);
		}

		delete(key) {
			this.values.delete(key);
		}
	}

	return {ConfigStore, stores};
};

const loadUpdateNotifier = async (t, spawn = t.fail) => {
	const {ConfigStore, stores} = createConfigStore();
	const {default: UpdateNotifier} = await esmock('../update-notifier.js', {
		'node:child_process': {spawn},
		configstore: ConfigStore,
	}, {
		'is-in-ci': false,
	});

	return {UpdateNotifier, stores};
};

let nodeEnvironment;

test.beforeEach(() => {
	nodeEnvironment = process.env.NODE_ENV;
	process.env.NODE_ENV = 'ava-test';
});

test.afterEach(() => {
	if (nodeEnvironment) {
		process.env.NODE_ENV = nodeEnvironment;
	} else {
		delete process.env.NODE_ENV;
	}
});

test('spawns a detached update check after the interval has elapsed', async t => {
	t.plan(7);

	const spawnCalls = [];
	const spawn = (command, arguments_, options) => {
		spawnCalls.push({command, arguments_, options});

		return {
			unref() {
				spawnCalls.at(-1).unrefCalled = true;
			},
		};
	};

	const {UpdateNotifier, stores} = await loadUpdateNotifier(t, spawn);
	const notifier = new UpdateNotifier({
		pkg: {
			name: 'update-notifier-test-package',
			version: '1.0.0',
		},
		updateCheckInterval: 0,
	});

	stores[0].set('lastUpdateCheck', Date.now() - 1);
	notifier.check();

	t.is(spawnCalls.length, 1);

	const [checkScriptPath, serializedOptions] = spawnCalls[0].arguments_;
	t.is(spawnCalls[0].command, process.execPath);
	t.is(path.basename(checkScriptPath), 'check.js');
	t.deepEqual(JSON.parse(serializedOptions).pkg, {
		name: 'update-notifier-test-package',
		version: '1.0.0',
	});
	t.deepEqual(spawnCalls[0].options, {
		detached: true,
		stdio: 'ignore',
	});
	t.true(spawnCalls[0].unrefCalled);
	t.is(stores[0].name, 'update-notifier-update-notifier-test-package');
});

test('uses cached update info once and refreshes the current version', async t => {
	const {UpdateNotifier, stores} = await loadUpdateNotifier(t);
	const notifier = new UpdateNotifier({
		pkg: {
			name: 'update-notifier-test-package',
			version: '2.0.0',
		},
	});

	stores[0].set('update', {
		name: 'update-notifier-test-package',
		current: '1.0.0',
		latest: '2.1.0',
		type: 'minor',
	});

	notifier.check();

	t.deepEqual(notifier.update, {
		name: 'update-notifier-test-package',
		current: '2.0.0',
		latest: '2.1.0',
		type: 'minor',
	});
	t.is(stores[0].get('update'), undefined);
});

test('does not spawn an update check when opted out', async t => {
	const {UpdateNotifier, stores} = await loadUpdateNotifier(t);
	const notifier = new UpdateNotifier({
		pkg: {
			name: 'update-notifier-test-package',
			version: '1.0.0',
		},
		updateCheckInterval: 0,
	});

	stores[0].set('optOut', true);
	stores[0].set('lastUpdateCheck', Date.now() - 1);

	t.notThrows(() => {
		notifier.check();
	});
});
