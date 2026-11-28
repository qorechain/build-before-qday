// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Pqc} from "./Pqc.sol";

/// @title AnchorVerifier
/// @notice Checks QoreChain settlement anchors of one rollup on the EVM lane: rebuilds the v2 anchor message the
///         layer creator signed (docs: architecture/multilayer-architecture "Reading anchors"), reads the creator's
///         registered ML-DSA-87 key with `pqcKeyStatus` and verifies the signature with `pqcVerify`. Verified anchors
///         can be recorded, so other contracts can read a batch's state root by its index.
/// @dev The v2 message is
///      "qorechain-multilayer-anchor-v2" ‖ BE64(len chain_id) ‖ chain_id ‖ BE64(len layer_id) ‖ layer_id
///      ‖ BE64(layer_height) ‖ BE64(len state_root) ‖ state_root ‖ BE64(len validator_set_hash) ‖ validator_set_hash
///      ‖ BE64(transaction_count) ‖ BE64(len compressed_state_proof) ‖ compressed_state_proof.
///      For an RDK batch: layer_height = batch index, state_root = batch state root, transaction_count = batch tx count,
///      empty validator_set_hash and compressed_state_proof. A valid signature shows the creator signed these bytes;
///      that the chain anchored them is what the RDK's chain-mode receipt check adds.
contract AnchorVerifier {
    bytes internal constant DOMAIN = "qorechain-multilayer-anchor-v2";

    struct Anchor {
        bytes stateRoot;
        uint64 transactionCount;
        uint64 recordedAt;
        bool conflicted;
        bytes conflictingRoot;
    }

    string public chainId;
    string public layerId;
    address public immutable creator;
    /// @notice keccak256 of the creator's registered ML-DSA-87 key, pinned at deployment: a key rotated afterwards is
    ///         refused (`KeyChanged`), so a rotation cannot make a forged anchor verify or an honest one stop verifying.
    bytes32 public immutable creatorKeyHash;

    mapping(uint64 => Anchor) internal anchors;
    uint64 public recordedCount;
    uint64 public conflictCount;

    event AnchorRecorded(uint64 indexed layerHeight, bytes stateRoot, uint64 transactionCount, address indexed recorder);

    event AnchorConflict(uint64 indexed layerHeight, bytes recordedRoot, bytes conflictingRoot, address indexed reporter);

    error AlreadyRecorded(uint64 layerHeight);
    error Conflicted(uint64 layerHeight);
    error BadAnchorSignature(uint64 layerHeight);
    error NotRecorded(uint64 layerHeight);
    error KeyChanged();

    constructor(string memory chainId_, string memory layerId_, address creator_) {
        chainId = chainId_;
        layerId = layerId_;
        creator = creator_;
        creatorKeyHash = keccak256(Pqc.keyOf(creator_));
    }

    /// @notice The exact bytes the creator signs for an anchor of this layer.
    function signBytes(
        uint64 layerHeight,
        bytes memory stateRoot,
        bytes memory validatorSetHash,
        uint64 transactionCount,
        bytes memory compressedStateProof
    ) public view returns (bytes memory) {
        bytes memory c = bytes(chainId);
        bytes memory l = bytes(layerId);
        return abi.encodePacked(
            DOMAIN,
            uint64(c.length), c,
            uint64(l.length), l,
            layerHeight,
            uint64(stateRoot.length), stateRoot,
            uint64(validatorSetHash.length), validatorSetHash,
            transactionCount,
            uint64(compressedStateProof.length), compressedStateProof
        );
    }

    /// @notice Whether `signature` is the creator's ML-DSA-87 signature over this anchor. Reverts if the precompiles
    ///         are not active or the creator's key is not a registered, possession-proven ML-DSA-87 key.
    function verifyAnchor(
        uint64 layerHeight,
        bytes memory stateRoot,
        bytes memory validatorSetHash,
        uint64 transactionCount,
        bytes memory compressedStateProof,
        bytes memory signature
    ) public view returns (bool) {
        bytes memory key = Pqc.keyOf(creator);
        if (keccak256(key) != creatorKeyHash) revert KeyChanged();
        return Pqc.verify(key, signature, signBytes(layerHeight, stateRoot, validatorSetHash, transactionCount, compressedStateProof));
    }

    /// @notice Verify an anchor and record its state root under its layer height. Anyone may record. A second anchor
    ///         for the same height with a valid creator signature over a different state root proves the creator
    ///         signed two roots for one batch: the height is latched as conflicted for good and `stateRootAt` reverts,
    ///         so no contract can act on either root.
    function recordAnchor(
        uint64 layerHeight,
        bytes calldata stateRoot,
        bytes calldata validatorSetHash,
        uint64 transactionCount,
        bytes calldata compressedStateProof,
        bytes calldata signature
    ) external {
        Anchor storage a = anchors[layerHeight];
        if (a.recordedAt != 0 && (a.conflicted || keccak256(a.stateRoot) == keccak256(stateRoot))) {
            revert AlreadyRecorded(layerHeight);
        }
        if (!verifyAnchor(layerHeight, stateRoot, validatorSetHash, transactionCount, compressedStateProof, signature)) {
            revert BadAnchorSignature(layerHeight);
        }
        if (a.recordedAt != 0) {
            a.conflicted = true;
            a.conflictingRoot = stateRoot;
            conflictCount++;
            emit AnchorConflict(layerHeight, a.stateRoot, stateRoot, msg.sender);
            return;
        }
        anchors[layerHeight] = Anchor(stateRoot, transactionCount, uint64(block.timestamp), false, "");
        recordedCount++;
        emit AnchorRecorded(layerHeight, stateRoot, transactionCount, msg.sender);
    }

    /// @notice The recorded state root at `layerHeight` (a batch index for an RDK rollup). A recorded root is signed by
    ///         the creator, not proven final: consumers that need finality read `AnchorRegistry.isFinal`.
    function stateRootAt(uint64 layerHeight) external view returns (bytes memory) {
        Anchor storage a = anchors[layerHeight];
        if (a.recordedAt == 0) revert NotRecorded(layerHeight);
        if (a.conflicted) revert Conflicted(layerHeight);
        return a.stateRoot;
    }

    function anchorAt(uint64 layerHeight) external view returns (Anchor memory) {
        return anchors[layerHeight];
    }
}
