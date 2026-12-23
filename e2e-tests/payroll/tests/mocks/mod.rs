//! Local counterparts for the CCTP messenger and one Blend reserve. Both
//! move real SAC balances, including the nested transfer on Blend supply.

// The messenger ABI and its generated client take eight arguments.
#![allow(clippy::too_many_arguments)]

use payroll::{BlendPositions, BlendRequest};
use soroban_sdk::{
    Address, BytesN, Env, Map, Vec, contract, contractevent, contractimpl, contracttype,
    symbol_short, token::TokenClient,
};

#[contractevent]
pub struct Burn {
    pub caller: Address,
    pub amount: i128,
    pub destination_domain: u32,
    pub mint_recipient: BytesN<32>,
    pub burn_token: Address,
    pub destination_caller: BytesN<32>,
    pub max_fee: i128,
    pub min_finality_threshold: u32,
}

#[contract]
pub struct Messenger;

#[contractimpl]
impl Messenger {
    pub fn deposit_for_burn(
        env: Env,
        caller: Address,
        amount: i128,
        destination_domain: u32,
        mint_recipient: BytesN<32>,
        burn_token: Address,
        destination_caller: BytesN<32>,
        max_fee: i128,
        min_finality_threshold: u32,
    ) {
        caller.require_auth();
        let messenger = env.current_contract_address();
        let token = TokenClient::new(&env, &burn_token);
        assert_eq!(token.allowance(&caller, &messenger), amount);
        let burn_amount = amount - amount % 10;
        token.transfer_from(&messenger, &caller, &messenger, &burn_amount);
        token.burn(&messenger, &burn_amount);
        Burn {
            caller,
            amount,
            destination_domain,
            mint_recipient,
            burn_token,
            destination_caller,
            max_fee,
            min_finality_threshold,
        }
        .publish(&env);
    }
}

pub const SCALE: i128 = 1_000_000_000_000;
pub const INDEX: u32 = 7;

#[contracttype]
pub struct Config {
    pub index: u32,
}

#[contracttype]
pub struct Data {
    pub b_rate: i128,
}

#[contracttype]
pub struct Reserve {
    pub asset: Address,
    pub config: Config,
    pub data: Data,
    pub scalar: i128,
}

#[contractevent]
struct Withdrawal {
    amount: i128,
    shares: i128,
}

#[contract]
pub struct Pool;

#[contractimpl]
impl Pool {
    pub fn set_rate(env: Env, asset: Address, rate: i128) {
        env.storage()
            .instance()
            .set(&symbol_short!("asset"), &asset);
        env.storage().instance().set(&symbol_short!("rate"), &rate);
    }

    pub fn get_reserve(env: Env, asset: Address) -> Reserve {
        let store = env.storage().instance();
        assert_eq!(store.get(&symbol_short!("asset")), Some(asset.clone()));
        Reserve {
            asset,
            config: Config { index: INDEX },
            data: Data {
                b_rate: store.get(&symbol_short!("rate")).expect("rate"),
            },
            scalar: 10_000_000,
        }
    }

    pub fn get_positions(env: Env, address: Address) -> BlendPositions {
        env.storage()
            .persistent()
            .get(&address)
            .unwrap_or_else(|| BlendPositions {
                collateral: Map::new(&env),
                liabilities: Map::new(&env),
                supply: Map::new(&env),
            })
    }

    pub fn submit(
        env: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<BlendRequest>,
    ) -> BlendPositions {
        spender.require_auth();
        if from != spender {
            from.require_auth();
        }
        assert_eq!(requests.len(), 1);
        let request = requests.first().expect("one request");
        let pool = env.current_contract_address();
        let token = TokenClient::new(&env, &request.address);
        let rate = Self::get_reserve(env.clone(), request.address).data.b_rate;
        let mut positions = Self::get_positions(env.clone(), from.clone());
        let held = positions.supply.get(INDEX).unwrap_or(0);
        let amount = request.amount;
        assert!(amount > 0);
        // Blend V2 pool/actions.rs: floor on supply, ceil on withdrawal,
        // capped at the user's aggregate position.
        let remaining = match request.request_type {
            0 => {
                token.transfer(&spender, &pool, &amount);
                held + amount * SCALE / rate
            }
            1 => {
                let needed = (amount * SCALE + rate - 1) / rate;
                let shares = needed.min(held);
                let out = amount.min(held * rate / SCALE);
                token.transfer(&pool, &to, &out);
                Withdrawal {
                    amount: out,
                    shares,
                }
                .publish(&env);
                held - shares
            }
            _ => panic!("unexpected request"),
        };
        if remaining == 0 {
            positions.supply.remove(INDEX);
        } else {
            positions.supply.set(INDEX, remaining);
        }
        env.storage().persistent().set(&from, &positions);
        positions
    }
}
