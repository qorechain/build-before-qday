// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

/// @title Pqc
/// @notice ML-DSA-87 checks through QoreChain's precompiles, failing closed.
/// @dev An address that is not an active precompile returns success with empty data, so every
///      call checks the length of what came back before decoding it.
library Pqc {
    address internal constant VERIFY = 0x0000000000000000000000000000000000000a01;
    address internal constant KEY_STATUS = 0x0000000000000000000000000000000000000a02;

    uint8 internal constant ALGORITHM_ML_DSA_87 = 1;
    uint256 internal constant PUBLIC_KEY_LENGTH = 2592;
    uint256 internal constant SIGNATURE_LENGTH = 4627;

    error PrecompileUnavailable();
    error KeyNotRegistered(address account);
    error KeyNotUsable(address account);
    error BadSignatureLength();

    /// @notice The registered ML-DSA-87 public key of `account`, proven by proof of possession.
    function keyOf(address account) internal view returns (bytes memory pubkey) {
        (bool ok, bytes memory ret) = KEY_STATUS.staticcall(abi.encodeWithSignature("pqcKeyStatus(address)", account));
        // (bool, uint8, bytes offset, bool) heads plus the bytes length word.
        if (!ok || ret.length < 160) revert PrecompileUnavailable();
        bool registered;
        uint8 algorithmId;
        bool possessionProven;
        (registered, algorithmId, pubkey, possessionProven) = abi.decode(ret, (bool, uint8, bytes, bool));
        if (!registered) revert KeyNotRegistered(account);
        if (algorithmId != ALGORITHM_ML_DSA_87 || !possessionProven || pubkey.length != PUBLIC_KEY_LENGTH) {
            revert KeyNotUsable(account);
        }
    }

    /// @notice Whether `signature` is a valid ML-DSA-87 signature of `message` under `pubkey`.
    function verify(bytes memory pubkey, bytes memory signature, bytes memory message) internal view returns (bool) {
        if (signature.length != SIGNATURE_LENGTH) revert BadSignatureLength();
        (bool ok, bytes memory ret) =
            VERIFY.staticcall(abi.encodeWithSignature("pqcVerify(bytes,bytes,bytes)", pubkey, signature, message));
        if (!ok || ret.length < 32) revert PrecompileUnavailable();
        return abi.decode(ret, (bool));
    }

    /// @notice Whether `account`'s registered key signed `message`.
    function verifyBy(address account, bytes memory signature, bytes memory message) internal view returns (bool) {
        return verify(keyOf(account), signature, message);
    }
}
