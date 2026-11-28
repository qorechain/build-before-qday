// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {AnchorVerifier} from "../src/AnchorVerifier.sol";
import {Pqc} from "../src/Pqc.sol";

/// Stand-in for `pqcKeyStatus` (0x…0a02): a registry the test fills.
contract MockKeyStatus {
    struct Entry {
        bool registered;
        uint8 algorithmId;
        bytes pubkey;
        bool proven;
    }

    mapping(address => Entry) internal entries;

    function setKey(address account, bytes calldata pubkey, uint8 algorithmId, bool proven) external {
        entries[account] = Entry(true, algorithmId, pubkey, proven);
    }

    function pqcKeyStatus(address account) external view returns (bool, uint8, bytes memory, bool) {
        Entry storage e = entries[account];
        return (e.registered, e.algorithmId, e.pubkey, e.proven);
    }
}

/// Stand-in for `pqcVerify` (0x…0a01). A test "signature" is valid when its first 32 bytes are
/// keccak256(pubkey, message). Foundry's local EVM has no QoreChain precompiles, so tests install these
/// with vm.etch; `npm run check` runs the same check against the real precompiles.
contract MockVerify {
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message) external pure returns (bool) {
        if (signature.length != 4627) return false;
        return bytes32(signature[:32]) == keccak256(abi.encodePacked(pubkey, message));
    }
}

contract AnchorVerifierTest is Test {
    address internal constant VERIFY = 0x0000000000000000000000000000000000000a01;
    address internal constant KEY_STATUS = 0x0000000000000000000000000000000000000a02;
    string internal constant CHAIN = "qorechain-diana";
    string internal constant LAYER = "my-rollup";

    address internal creator = makeAddr("creator");
    address internal mallory = makeAddr("mallory");
    AnchorVerifier internal verifier;
    bytes internal root = hex"3b748a22b9f669ce0590dbc17e2f324e4929195b3ce34b89b1a359b13edf0b80";

    function pubkeyOf(address who) internal pure returns (bytes memory pk) {
        pk = new bytes(2592);
        bytes32 seed = keccak256(abi.encodePacked("pk", who));
        for (uint256 i = 0; i < 32; i++) pk[i] = seed[i];
    }

    function sign(address who, bytes memory message) internal pure returns (bytes memory sig) {
        sig = new bytes(4627);
        bytes32 tag = keccak256(abi.encodePacked(pubkeyOf(who), message));
        for (uint256 i = 0; i < 32; i++) sig[i] = tag[i];
    }

    function setUp() public {
        vm.etch(KEY_STATUS, address(new MockKeyStatus()).code);
        vm.etch(VERIFY, address(new MockVerify()).code);
        MockKeyStatus(KEY_STATUS).setKey(creator, pubkeyOf(creator), 1, true);
        MockKeyStatus(KEY_STATUS).setKey(mallory, pubkeyOf(mallory), 1, true);
        verifier = new AnchorVerifier(CHAIN, LAYER, creator);
    }

    function anchorSig(address who, uint64 height, bytes memory stateRoot, uint64 txCount) internal view returns (bytes memory) {
        return sign(who, verifier.signBytes(height, stateRoot, "", txCount, ""));
    }

    /// The contract rebuilds, byte for byte, the v2 anchor message of a real testnet anchor.
    function test_rebuildsTheSignBytesOfARealAnchor() public {
        string memory json = vm.readFile("test/vectors/anchor.json");
        address real = vm.parseJsonAddress(json, ".creatorEvm");
        MockKeyStatus(KEY_STATUS).setKey(real, pubkeyOf(real), 1, true);
        AnchorVerifier v = new AnchorVerifier(vm.parseJsonString(json, ".chainId"), vm.parseJsonString(json, ".layerId"), real);
        bytes memory rebuilt = v.signBytes(
            uint64(vm.parseJsonUint(json, ".layerHeight")),
            vm.parseJsonBytes(json, ".stateRoot"),
            vm.parseJsonBytes(json, ".validatorSetHash"),
            uint64(vm.parseJsonUint(json, ".transactionCount")),
            vm.parseJsonBytes(json, ".compressedStateProof")
        );
        assertEq(rebuilt, vm.parseJsonBytes(json, ".signBytes"));
    }

    function test_creatorsSignatureVerifies() public view {
        assertTrue(verifier.verifyAnchor(0, root, "", 20, "", anchorSig(creator, 0, root, 20)));
    }

    function test_anotherSignerOrAChangedFieldDoesNot() public view {
        assertFalse(verifier.verifyAnchor(0, root, "", 20, "", anchorSig(mallory, 0, root, 20)));
        bytes memory sig = anchorSig(creator, 0, root, 20);
        assertFalse(verifier.verifyAnchor(1, root, "", 20, "", sig));
        assertFalse(verifier.verifyAnchor(0, root, "", 21, "", sig));
    }

    function test_recordsOnceAndServesTheRoot() public {
        bytes memory sig = anchorSig(creator, 0, root, 20);
        vm.prank(mallory); // anyone may record a valid anchor
        verifier.recordAnchor(0, root, "", 20, "", sig);
        assertEq(verifier.stateRootAt(0), root);
        vm.expectRevert(abi.encodeWithSelector(AnchorVerifier.AlreadyRecorded.selector, uint64(0)));
        verifier.recordAnchor(0, root, "", 20, "", sig);
    }

    function test_twoSignedRootsForOneHeightLatchIt() public {
        bytes memory other = hex"00000000000000000000000000000000000000000000000000000000000000ff";
        verifier.recordAnchor(4, root, "", 2, "", anchorSig(creator, 4, root, 2));
        bytes memory otherSig = anchorSig(creator, 4, other, 2);
        verifier.recordAnchor(4, other, "", 2, "", otherSig);
        vm.expectRevert(abi.encodeWithSelector(AnchorVerifier.Conflicted.selector, uint64(4)));
        verifier.stateRootAt(4);
    }

    function test_creatorKeyIsPinned() public {
        bytes memory sig = anchorSig(creator, 6, root, 1);
        MockKeyStatus(KEY_STATUS).setKey(creator, pubkeyOf(mallory), 1, true); // the key is rotated
        vm.expectRevert(AnchorVerifier.KeyChanged.selector);
        verifier.recordAnchor(6, root, "", 1, "", sig);
    }

    function test_failsClosedWithoutThePrecompiles() public {
        bytes memory sig = anchorSig(creator, 0, root, 20);
        vm.etch(KEY_STATUS, "");
        vm.expectRevert(Pqc.PrecompileUnavailable.selector);
        verifier.verifyAnchor(0, root, "", 20, "", sig);
    }
}
