import type {IbkrGatewayLauncher} from './gateway/IbkrGatewayLauncher.js';
import {IbkrGatewayStage, type IbkrGatewayState} from './gateway/IbkrGatewayState.js';
import type {IbkrBrokerOptions} from './IbkrBrokerOptions.js';

/**
 * Runs the gateway for a broker that was given credentials.
 *
 * The launcher is imported dynamically and only on first use: it reaches `node:child_process` and
 * Playwright, which a bundler following this package's static graph for the browser cannot
 * resolve. Starting it is lazy for a second reason too: a fresh login waits on the IB Key push,
 * which must not block construction.
 */
export class IbkrGatewayHandle {
  readonly #options: IbkrBrokerOptions;
  #launcher?: Promise<IbkrGatewayLauncher> | undefined;
  /**
   * A local snapshot updated by the launcher's callback rather than read off the launcher, which
   * only exists once the dynamic import has resolved.
   */
  #state: IbkrGatewayState = {stage: IbkrGatewayStage.IDLE};

  private constructor(options: IbkrBrokerOptions) {
    this.#options = options;
  }

  /** Credentials mean "run the gateway for me". Without them it is somebody else's to run. */
  static of(options: IbkrBrokerOptions | undefined): IbkrGatewayHandle | undefined {
    return options?.account && options.password ? new IbkrGatewayHandle({...options}) : undefined;
  }

  get state(): IbkrGatewayState {
    return this.#state;
  }

  async launch(): Promise<void> {
    const options = this.#options;
    this.#launcher ??= import('./gateway/IbkrGatewayLauncher.js').then(({IbkrGatewayLauncher}) =>
      IbkrGatewayLauncher.for({
        account: options.account ?? '',
        accountId: options.accountId,
        gatewayUrl: options.gatewayUrl,
        onStateChange: state => {
          this.#state = state;
          options.onGatewayStateChange?.(state);
        },
        paper: options.paper,
        password: options.password ?? '',
        twoFactorMethod: options.twoFactorMethod,
      })
    );

    await (
      await this.#launcher
    ).ready;
  }

  /**
   * Enrollment starts without an account id. Once the credentialed session reveals it, bind the
   * shared launcher before another broker can mistake this gateway for an unowned session.
   */
  async bindAccountId(accountId: string): Promise<void> {
    (await this.#launcher)?.bindAccountId(accountId);
  }

  /** Only a gateway this broker started is stopped; see `IbkrGatewayLauncher.stop`. */
  stop(): void {
    void this.#launcher?.then(launcher => launcher.stop());
  }
}
